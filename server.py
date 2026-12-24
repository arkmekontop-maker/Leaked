#!/usr/bin/env python3
"""LeakedWiki.site — local vault server + handle scanner (standard library only).

Serves the app on http://127.0.0.1:<port> and stores every note as a plain
Markdown file with YAML front matter inside the vault folder (default: ./vault).

Security model:
  * binds to localhost (127.0.0.1) only
  * API calls require a local Host header; state-changing calls also require a
    same-origin Origin header
  * static files are allow-listed (vault, dotfiles and server source are never served)
  * handle-scanner requests only go to the fixed platform allow-list below, only
    when the analyst clicks Scan, and cross-site scan requests are rejected
  * there is no telemetry and no other outbound network access
"""
from __future__ import annotations

import argparse
import html
import json
import os
import posixpath
import re
import shutil
import ssl
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

APP_NAME = 'leakedwiki'
APP_VERSION = 2
APP_DIR = Path(__file__).resolve().parent
MAX_BODY = 8 * 1024 * 1024
NAME_RE = re.compile(r'^[^<>:"/\\|?*\x00-\x1f]{1,140}\.md$')
ALLOWED_HOSTS = {'127.0.0.1', 'localhost', '[::1]'}
RESERVED_NAMES = {'CON', 'PRN', 'AUX', 'NUL'} | {f'COM{i}' for i in range(1, 10)} | {f'LPT{i}' for i in range(1, 10)}
STATIC_DIRS = ('/css/', '/js/', '/data/')

# Public scan API mode (--public-scan): stateless scan endpoints only, no vault.
PUBLIC_SCAN = False
PUBLIC_ORIGINS: set[str] = set()
PUBLIC_RATE: dict = {}
PUBLIC_RATE_LOCK = threading.Lock()
PUBLIC_RATE_MAX = 120
PUBLIC_RATE_WINDOW = 300


# =====================================================================
#  Handle scanner — public profile checks against a fixed platform list
# =====================================================================
SCAN_UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
           '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')
SCAN_HEADERS = {
    'User-Agent': SCAN_UA,
    'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'identity',
}
SCAN_TIMEOUT = 8
SCAN_MAX_BYTES = 350_000
SCAN_CACHE_TTL = 300
SCAN_CACHE: dict = {}
SCAN_CACHE_LOCK = threading.Lock()
SSL_CTX = ssl.create_default_context()
TITLE_RE = re.compile(r'<title[^>]*>(.*?)</title>', re.S | re.I)
HANDLE_RE = re.compile(r'^[A-Za-z0-9._-]{1,40}$')


def _http_get(url: str, headers: dict | None = None) -> dict:
    hdrs = dict(SCAN_HEADERS)
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=SCAN_TIMEOUT, context=SSL_CTX) as resp:
            body = resp.read(SCAN_MAX_BYTES).decode('utf-8', 'replace')
            return {'code': int(resp.status), 'body': body, 'error': ''}
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read(SCAN_MAX_BYTES).decode('utf-8', 'replace')
        except Exception:
            body = ''
        return {'code': int(exc.code), 'body': body, 'error': ''}
    except Exception as exc:  # timeout, DNS, TLS, connection reset…
        return {'code': 0, 'body': '', 'error': f'{type(exc).__name__}: {str(exc)[:120]}'}


def _page_title(body: str) -> str:
    m = TITLE_RE.search(body or '')
    return re.sub(r'\s+', ' ', html.unescape(m.group(1))).strip() if m else ''


def _is_challenge(body: str) -> bool:
    head = (body or '')[:9000].lower()
    return ('just a moment' in head or 'attention required' in head or 'cf-chl' in head
            or 'enable javascript and cookies to continue' in head)


def _st(status: str, code: int, reason: str):
    return status, code, reason


def _net_err(r: dict):
    return _st('unknown', 0, 'Network error — ' + (r.get('error') or 'no response'))


def _check_simple(handle: str, url: str):
    r = _http_get(url)
    code = r['code']
    if code == 200:
        if _is_challenge(r['body']):
            return _st('unknown', code, 'Anti-bot challenge — open manually')
        return _st('found', code, 'Profile page reachable (HTTP 200)')
    if code == 404:
        return _st('not_found', code, 'No profile found (HTTP 404)')
    if code == 0:
        return _net_err(r)
    if code in (401, 403, 429):
        return _st('unknown', code, 'Blocked or rate-limited by the platform — open manually')
    return _st('unknown', code, f'Unexpected HTTP {code}')


def _check_gitlab(handle: str, url: str):
    r = _http_get('https://gitlab.com/api/v4/users?username=' + quote(handle, safe=''))
    if r['code'] == 200:
        try:
            users = json.loads(r['body'])
        except Exception:
            return _st('unknown', 200, 'Unexpected GitLab API response')
        if isinstance(users, list):
            hit = any(isinstance(u, dict) and str(u.get('username', '')).lower() == handle.lower() for u in users)
            if hit:
                return _st('found', 200, 'Listed by GitLab public API')
            return _st('not_found', 200, 'No GitLab account with this username')
        return _st('unknown', 200, 'Unexpected GitLab API response')
    if r['code'] == 404:
        return _st('not_found', 404, 'No GitLab account with this username')
    if r['code'] == 0:
        return _net_err(r)
    return _st('unknown', r['code'], f'GitLab API returned HTTP {r["code"]}')


def _check_x(handle: str, url: str):
    r = _http_get('https://publish.twitter.com/oembed?url=' + quote('https://twitter.com/' + handle, safe=''))
    if r['code'] == 200:
        try:
            data = json.loads(r['body'])
        except Exception:
            data = {}
        if isinstance(data, dict) and (data.get('url') or data.get('html')):
            return _st('found', 200, 'Profile resolved by X oEmbed')
        return _st('unknown', 200, 'Unexpected X oEmbed response')
    if r['code'] in (400, 404):
        return _st('not_found', r['code'], 'No X profile found')
    if r['code'] == 0:
        return _net_err(r)
    return _st('unknown', r['code'], f'X oEmbed returned HTTP {r["code"]}')


def _check_tiktok(handle: str, url: str):
    r = _http_get('https://www.tiktok.com/oembed?url=' + quote('https://www.tiktok.com/@' + handle, safe=''))
    if r['code'] == 200:
        try:
            data = json.loads(r['body'])
        except Exception:
            data = {}
        if isinstance(data, dict) and data.get('author_url'):
            return _st('found', 200, 'Profile resolved by TikTok oEmbed')
        return _st('unknown', 200, 'Unexpected TikTok oEmbed response')
    if r['code'] in (400, 404):
        return _st('not_found', r['code'], 'No TikTok profile found')
    if r['code'] == 0:
        return _net_err(r)
    return _st('unknown', r['code'], f'TikTok oEmbed returned HTTP {r["code"]}')


def _check_twitch(handle: str, url: str):
    r = _http_get(url)
    code = r['code']
    if code == 0:
        return _net_err(r)
    if code == 404:
        return _st('not_found', 404, 'No Twitch channel found')
    if code != 200:
        return _st('unknown', code, f'Twitch returned HTTP {code}')
    if _is_challenge(r['body']):
        return _st('unknown', code, 'Anti-bot challenge — open manually')
    title = _page_title(r['body'])
    low = title.lower()
    if not title or low == 'twitch':
        return _st('not_found', code, 'No Twitch channel found')
    if ' - ' in title and 'twitch' in low:
        return _st('found', code, 'Channel page resolved')
    return _st('unknown', code, 'Twitch page did not match the expected profile layout')


def _check_telegram(handle: str, url: str):
    r = _http_get(url)
    code = r['code']
    if code == 0:
        return _net_err(r)
    if code == 404:
        return _st('not_found', 404, 'No Telegram account with this username')
    if code != 200:
        return _st('unknown', code, f'Telegram returned HTTP {code}')
    body = r['body']
    title = _page_title(body)
    if 'tgme_page_title' in body:
        return _st('found', 200, 'Telegram page resolved')
    if title.startswith('Telegram: Contact @'):
        return _st('not_found', 200, 'No Telegram account with this username')
    return _st('unknown', 200, 'Telegram page did not match the expected profile layout')


def _check_bluesky(handle: str, url: str):
    actor = handle + '.bsky.social'
    r = _http_get('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=' + quote(actor, safe=''))
    if r['code'] == 200:
        try:
            data = json.loads(r['body'])
        except Exception:
            data = {}
        if isinstance(data, dict) and data.get('did'):
            return _st('found', 200, 'Listed by Bluesky public API')
        return _st('unknown', 200, 'Unexpected Bluesky API response')
    if r['code'] in (400, 404):
        return _st('not_found', r['code'], 'No Bluesky account at ' + actor)
    if r['code'] == 0:
        return _net_err(r)
    return _st('unknown', r['code'], f'Bluesky API returned HTTP {r["code"]}')


def _check_hackernews(handle: str, url: str):
    r = _http_get(url)
    code = r['code']
    if code == 0:
        return _net_err(r)
    if code == 404:
        return _st('not_found', 404, 'No Hacker News account with this username')
    if code != 200:
        return _st('unknown', code, f'Hacker News returned HTTP {code}')
    title = _page_title(r['body'])
    if title.startswith('Profile: ') and 'Hacker News' in title:
        return _st('found', 200, 'Profile page resolved')
    if 'No such user' in r['body'] or len(r['body'].strip()) < 80:
        return _st('not_found', 200, 'No Hacker News account with this username')
    return _st('unknown', 200, 'Hacker News page did not match the expected profile layout')


def _check_steam(handle: str, url: str):
    r = _http_get(url)
    code = r['code']
    if code == 0:
        return _net_err(r)
    if code == 404:
        return _st('not_found', 404, 'No Steam profile found')
    if code != 200:
        return _st('unknown', code, f'Steam returned HTTP {code}')
    title = _page_title(r['body'])
    low = title.lower()
    if 'steam community :: error' in low:
        return _st('not_found', 200, 'No Steam profile with this custom URL')
    if 'steam community ::' in low:
        return _st('found', 200, 'Profile page resolved')
    return _st('unknown', 200, 'Steam page did not match the expected profile layout')


# id -> label, public profile URL template, handle validity pattern, checker.
# Keep the ids in sync with js/scan.js (PLATFORMS).
PLATFORMS: dict[str, dict] = {
    'github': {
        'label': 'GitHub', 'profile': 'https://github.com/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$'), 'check': _check_simple,
    },
    'gitlab': {
        'label': 'GitLab', 'profile': 'https://gitlab.com/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}$'), 'check': _check_gitlab,
    },
    'x': {
        'label': 'X / Twitter', 'profile': 'https://x.com/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{1,15}$'), 'check': _check_x,
    },
    'youtube': {
        'label': 'YouTube', 'profile': 'https://www.youtube.com/@{u}',
        'pattern': re.compile(r'^[A-Za-z0-9._-]{3,30}$'), 'check': _check_simple,
    },
    'tiktok': {
        'label': 'TikTok', 'profile': 'https://www.tiktok.com/@{u}',
        'pattern': re.compile(r'^[A-Za-z0-9._]{2,24}$'), 'check': _check_tiktok,
    },
    'twitch': {
        'label': 'Twitch', 'profile': 'https://www.twitch.tv/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{4,25}$'), 'check': _check_twitch,
    },
    'telegram': {
        'label': 'Telegram', 'profile': 'https://t.me/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{5,32}$'), 'check': _check_telegram,
    },
    'bluesky': {
        'label': 'Bluesky', 'profile': 'https://bsky.app/profile/{u}.bsky.social',
        'pattern': re.compile(r'^[A-Za-z0-9](?:[A-Za-z0-9-]{0,46}[A-Za-z0-9])?$'), 'check': _check_bluesky,
    },
    'mastodon': {
        'label': 'Mastodon', 'profile': 'https://mastodon.social/@{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{1,30}$'), 'check': _check_simple,
    },
    'keybase': {
        'label': 'Keybase', 'profile': 'https://keybase.io/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{2,30}$'), 'check': _check_simple,
    },
    'steam': {
        'label': 'Steam', 'profile': 'https://steamcommunity.com/id/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_-]{2,32}$'), 'check': _check_steam,
    },
    'hackernews': {
        'label': 'Hacker News', 'profile': 'https://news.ycombinator.com/user?id={u}',
        'pattern': re.compile(r'^[A-Za-z0-9_-]{2,15}$'), 'check': _check_hackernews,
    },
    'devto': {
        'label': 'DEV Community', 'profile': 'https://dev.to/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_]{2,30}$'), 'check': _check_simple,
    },
    'soundcloud': {
        'label': 'SoundCloud', 'profile': 'https://soundcloud.com/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_-]{3,25}$'), 'check': _check_simple,
    },
    'aboutme': {
        'label': 'about.me', 'profile': 'https://about.me/{u}',
        'pattern': re.compile(r'^[A-Za-z0-9_-]{3,30}$'), 'check': _check_simple,
    },
}


def scan_profile(platform_id: str, handle: str) -> dict:
    spec = PLATFORMS[platform_id]
    url = spec['profile'].format(u=handle)
    result = {
        'platform': platform_id, 'label': spec['label'], 'handle': handle, 'url': url,
        'status': 'unknown', 'httpStatus': 0, 'reason': '',
        'checkedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'cached': False,
    }
    if not spec['pattern'].match(handle):
        result['status'] = 'invalid'
        result['reason'] = 'Not a valid handle on ' + spec['label']
        return result

    key = (platform_id, handle.lower())
    now = time.time()
    with SCAN_CACHE_LOCK:
        hit = SCAN_CACHE.get(key)
        if hit and (now - hit[0]) < SCAN_CACHE_TTL:
            cached = dict(hit[1])
            cached['cached'] = True
            return cached

    try:
        status, code, reason = spec['check'](handle, url)
    except Exception as exc:  # a checker bug must never break the endpoint
        status, code, reason = 'unknown', 0, f'Check failed: {type(exc).__name__}'
    result['status'] = status
    result['httpStatus'] = code
    result['reason'] = reason

    with SCAN_CACHE_LOCK:
        if len(SCAN_CACHE) > 600:
            cutoff = time.time() - SCAN_CACHE_TTL
            for stale in [k for k, v in SCAN_CACHE.items() if v[0] < cutoff]:
                SCAN_CACHE.pop(stale, None)
        SCAN_CACHE[key] = (time.time(), dict(result))
    return result


# =====================================================================
#  Phone scanner — offline number intelligence + public web mentions
# =====================================================================
PHONE_INPUT_RE = re.compile(r'^\+?[\d\s().\-/]{4,30}$')
PHONE_CACHE: dict = {}
PHONE_CACHE_LOCK = threading.Lock()
PHONE_CACHE_TTL = 300
BING_RSS_URL = 'https://www.bing.com/search?format=rss&q='

# ITU-T E.164 calling codes -> (ISO 3166-1 alpha-2, English country name).
# Shared codes (+1 NANP, +7 RU/KZ) are refined from the national prefix below.
_CALLING_CODE_DATA = """
1|US|United States / Canada
7|RU|Russia / Kazakhstan
20|EG|Egypt
27|ZA|South Africa
30|GR|Greece
31|NL|Netherlands
32|BE|Belgium
33|FR|France
34|ES|Spain
36|HU|Hungary
39|IT|Italy
40|RO|Romania
41|CH|Switzerland
43|AT|Austria
44|GB|United Kingdom
45|DK|Denmark
46|SE|Sweden
47|NO|Norway
48|PL|Poland
49|DE|Germany
51|PE|Peru
52|MX|Mexico
53|CU|Cuba
54|AR|Argentina
55|BR|Brazil
56|CL|Chile
57|CO|Colombia
58|VE|Venezuela
60|MY|Malaysia
61|AU|Australia
62|ID|Indonesia
63|PH|Philippines
64|NZ|New Zealand
65|SG|Singapore
66|TH|Thailand
81|JP|Japan
82|KR|South Korea
84|VN|Vietnam
86|CN|China
90|TR|Türkiye
91|IN|India
92|PK|Pakistan
93|AF|Afghanistan
94|LK|Sri Lanka
95|MM|Myanmar
98|IR|Iran
211|SS|South Sudan
212|MA|Morocco
213|DZ|Algeria
216|TN|Tunisia
218|LY|Libya
220|GM|Gambia
221|SN|Senegal
222|MR|Mauritania
223|ML|Mali
224|GN|Guinea
225|CI|Côte d'Ivoire
226|BF|Burkina Faso
227|NE|Niger
228|TG|Togo
229|BJ|Benin
230|MU|Mauritius
231|LR|Liberia
232|SL|Sierra Leone
233|GH|Ghana
234|NG|Nigeria
235|TD|Chad
236|CF|Central African Republic
237|CM|Cameroon
238|CV|Cabo Verde
239|ST|São Tomé and Príncipe
240|GQ|Equatorial Guinea
241|GA|Gabon
242|CG|Congo
243|CD|DR Congo
244|AO|Angola
245|GW|Guinea-Bissau
247|AC|Ascension Island
248|SC|Seychelles
249|SD|Sudan
250|RW|Rwanda
251|ET|Ethiopia
252|SO|Somalia
253|DJ|Djibouti
254|KE|Kenya
255|TZ|Tanzania
256|UG|Uganda
257|BI|Burundi
258|MZ|Mozambique
260|ZM|Zambia
261|MG|Madagascar
262|RE|Réunion / Mayotte
263|ZW|Zimbabwe
264|NA|Namibia
265|MW|Malawi
266|LS|Lesotho
267|BW|Botswana
268|SZ|Eswatini
269|KM|Comoros
290|SH|Saint Helena
291|ER|Eritrea
297|AW|Aruba
298|FO|Faroe Islands
299|GL|Greenland
350|GI|Gibraltar
351|PT|Portugal
352|LU|Luxembourg
353|IE|Ireland
354|IS|Iceland
355|AL|Albania
356|MT|Malta
357|CY|Cyprus
358|FI|Finland
359|BG|Bulgaria
370|LT|Lithuania
371|LV|Latvia
372|EE|Estonia
373|MD|Moldova
374|AM|Armenia
375|BY|Belarus
376|AD|Andorra
377|MC|Monaco
378|SM|San Marino
380|UA|Ukraine
381|RS|Serbia
382|ME|Montenegro
383|XK|Kosovo
385|HR|Croatia
386|SI|Slovenia
387|BA|Bosnia and Herzegovina
389|MK|North Macedonia
420|CZ|Czechia
421|SK|Slovakia
423|LI|Liechtenstein
500|FK|Falkland Islands
501|BZ|Belize
502|GT|Guatemala
503|SV|El Salvador
504|HN|Honduras
505|NI|Nicaragua
506|CR|Costa Rica
507|PA|Panama
508|PM|Saint Pierre and Miquelon
509|HT|Haiti
590|GP|Guadeloupe
591|BO|Bolivia
592|GY|Guyana
593|EC|Ecuador
594|GF|French Guiana
595|PY|Paraguay
596|MQ|Martinique
597|SR|Suriname
598|UY|Uruguay
599|CW|Curaçao / Caribbean Netherlands
670|TL|Timor-Leste
672|NF|Norfolk Island
673|BN|Brunei
674|NR|Nauru
675|PG|Papua New Guinea
676|TO|Tonga
677|SB|Solomon Islands
678|VU|Vanuatu
679|FJ|Fiji
680|PW|Palau
681|WF|Wallis and Futuna
682|CK|Cook Islands
683|NU|Niue
685|WS|Samoa
686|KI|Kiribati
687|NC|New Caledonia
688|TV|Tuvalu
689|PF|French Polynesia
690|TK|Tokelau
691|FM|Micronesia
692|MH|Marshall Islands
850|KP|North Korea
852|HK|Hong Kong
853|MO|Macao
855|KH|Cambodia
856|LA|Laos
880|BD|Bangladesh
886|TW|Taiwan
960|MV|Maldives
961|LB|Lebanon
962|JO|Jordan
963|SY|Syria
964|IQ|Iraq
965|KW|Kuwait
966|SA|Saudi Arabia
967|YE|Yemen
968|OM|Oman
970|PS|Palestine
971|AE|United Arab Emirates
972|IL|Israel
973|BH|Bahrain
974|QA|Qatar
975|BT|Bhutan
976|MN|Mongolia
977|NP|Nepal
992|TJ|Tajikistan
993|TM|Turkmenistan
994|AZ|Azerbaijan
995|GE|Georgia
996|KG|Kyrgyzstan
998|UZ|Uzbekistan
"""
CALLING_CODES: dict[str, tuple[str, str]] = {}
for _row in _CALLING_CODE_DATA.strip().splitlines():
    _code, _iso, _name = _row.split('|', 2)
    CALLING_CODES[_code] = (_iso, _name)
CALLING_CODES_BY_LEN = sorted(CALLING_CODES, key=len, reverse=True)

# Default country for national-format input -> calling code (kept in sync with
# the <select id="phone-country"> options in js/scan.js).
COUNTRY_DIAL_CODES = {
    'DE': '49', 'AT': '43', 'CH': '41', 'GB': '44', 'FR': '33', 'NL': '31', 'BE': '32',
    'LU': '352', 'IT': '39', 'ES': '34', 'PT': '351', 'PL': '48', 'CZ': '420', 'SK': '421',
    'HU': '36', 'RO': '40', 'DK': '45', 'SE': '46', 'NO': '47', 'FI': '358', 'IE': '353',
    'TR': '90', 'US': '1', 'CA': '1', 'AU': '61', 'NZ': '64', 'BR': '55', 'MX': '52',
    'IN': '91', 'JP': '81', 'CN': '86', 'RU': '7', 'UA': '380', 'ZA': '27', 'AE': '971',
    'IL': '972', 'SA': '966',
}

# Plausible national significant number (NSN) length ranges, by calling code.
# Outside these ranges the number is still parsed but flagged invalid.
NSN_LENGTHS = {
    '1': (10, 10), '7': (10, 10), '20': (10, 10), '27': (9, 9), '30': (10, 10), '31': (9, 9),
    '32': (8, 9), '33': (9, 9), '34': (9, 9), '36': (8, 9), '39': (6, 11), '40': (9, 9),
    '41': (9, 9), '43': (4, 13), '44': (7, 10), '45': (8, 8), '46': (7, 9), '47': (8, 8),
    '48': (9, 9), '49': (6, 11), '51': (8, 9), '52': (10, 10), '53': (6, 8), '54': (10, 10),
    '55': (10, 11), '56': (9, 9), '57': (10, 10), '58': (10, 10), '60': (8, 10), '61': (9, 9),
    '62': (8, 11), '63': (10, 10), '64': (8, 10), '65': (8, 8), '66': (9, 9), '81': (9, 10),
    '82': (8, 10), '84': (9, 10), '86': (10, 11), '90': (10, 10), '91': (10, 10), '92': (9, 10),
    '93': (9, 9), '94': (9, 9), '95': (8, 10), '98': (10, 10), '212': (9, 9), '213': (9, 9),
    '216': (8, 8), '218': (9, 9), '220': (7, 7), '221': (9, 9), '225': (8, 10), '233': (9, 9),
    '234': (8, 10), '237': (9, 9), '243': (9, 9), '244': (9, 9), '249': (9, 9), '250': (9, 9),
    '251': (9, 9), '254': (9, 9), '255': (9, 9), '256': (9, 9), '258': (9, 9), '260': (9, 9),
    '263': (9, 9), '264': (9, 9), '267': (8, 8), '350': (8, 8), '351': (9, 9), '352': (6, 11),
    '353': (7, 9), '354': (7, 7), '355': (8, 9), '356': (8, 8), '357': (8, 8), '358': (6, 10),
    '359': (7, 9), '370': (8, 8), '371': (8, 8), '372': (7, 8), '373': (8, 8), '374': (8, 8),
    '375': (9, 9), '380': (9, 9), '381': (8, 9), '382': (8, 8), '383': (8, 8), '385': (8, 9),
    '386': (8, 8), '387': (8, 8), '389': (8, 8), '420': (9, 9), '421': (9, 9), '423': (7, 7),
    '852': (8, 8), '853': (8, 8), '855': (8, 9), '856': (8, 10), '880': (10, 10), '886': (9, 9),
    '960': (7, 7), '961': (7, 8), '962': (9, 9), '963': (9, 9), '964': (10, 10), '965': (8, 8),
    '966': (9, 9), '967': (9, 9), '968': (8, 8), '971': (9, 9), '972': (9, 9), '973': (8, 8),
    '974': (8, 8), '975': (8, 8), '976': (8, 8), '977': (10, 10), '992': (9, 9), '993': (8, 8),
    '994': (9, 9), '995': (9, 9), '996': (9, 9), '998': (9, 9),
}

LINE_LABELS = {
    'mobile': 'Mobile', 'fixed_line': 'Fixed line', 'fixed_or_mobile': 'Fixed or mobile',
    'voip': 'VoIP / non-geographic', 'toll_free': 'Toll-free', 'premium_rate': 'Premium rate',
    'special': 'Special / service number', 'unknown': 'Unknown',
}

# --- Germany: the most detailed dataset (mobile prefixes + area codes) -----
DE_MOBILE_CARRIERS = {
    '151': 'Telekom', '152': 'Vodafone', '155': 'Telefónica (o2) / 1&1', '156': '1&1',
    '157': 'Telefónica (o2) / 1&1', '160': 'Telekom', '162': 'Vodafone',
    '163': 'Telefónica (o2, former E-Plus)', '170': 'Telekom', '171': 'Telekom',
    '172': 'Vodafone', '173': 'Vodafone', '174': 'Vodafone', '175': 'Telekom',
    '176': 'Telefónica (o2, former E-Plus)', '177': 'Telefónica (o2, former E-Plus)',
}
DE_AREA_CODES = {
    '30': 'Berlin', '40': 'Hamburg', '69': 'Frankfurt am Main', '89': 'München',
    '221': 'Köln', '211': 'Düsseldorf', '228': 'Bonn', '231': 'Dortmund', '234': 'Bochum',
    '201': 'Essen', '202': 'Wuppertal', '203': 'Duisburg', '209': 'Gelsenkirchen', '241': 'Aachen',
    '251': 'Münster', '281': 'Wesel', '421': 'Bremen', '441': 'Oldenburg', '451': 'Lübeck',
    '461': 'Flensburg', '471': 'Bremerhaven', '511': 'Hannover', '521': 'Bielefeld', '531': 'Braunschweig',
    '541': 'Osnabrück', '551': 'Göttingen', '561': 'Kassel', '571': 'Minden', '611': 'Wiesbaden',
    '621': 'Mannheim', '631': 'Kaiserslautern', '641': 'Gießen', '651': 'Trier', '661': 'Fulda',
    '681': 'Saarbrücken', '711': 'Stuttgart', '721': 'Karlsruhe', '731': 'Ulm', '741': 'Rottweil',
    '751': 'Ravensburg', '761': 'Freiburg im Breisgau', '771': 'Donaueschingen', '781': 'Offenburg',
    '791': 'Schwäbisch Hall', '821': 'Augsburg', '841': 'Ingolstadt', '851': 'Passau', '861': 'Traunstein',
    '871': 'Landshut', '911': 'Nürnberg', '921': 'Bayreuth', '931': 'Würzburg', '941': 'Regensburg',
    '951': 'Bamberg', '961': 'Weiden in der Oberpfalz', '971': 'Bad Kissingen', '981': 'Ansbach',
    '991': 'Deggendorf', '341': 'Leipzig', '351': 'Dresden', '361': 'Erfurt', '371': 'Chemnitz',
    '381': 'Rostock', '391': 'Magdeburg', '345': 'Halle (Saale)', '365': 'Gera', '369': 'Suhl',
}

AT_MOBILE_PREFIXES = {'650', '660', '664', '670', '676', '677', '680', '681', '688', '690', '699'}
AT_AREA_CODES = {
    '1': 'Wien', '662': 'Salzburg', '512': 'Innsbruck', '732': 'Linz', '316': 'Graz',
    '463': 'Klagenfurt am Wörthersee', '2742': 'St. Pölten', '5574': 'Bregenz', '4852': 'Lienz',
}
CH_MOBILE_PREFIXES = {'74', '75', '76', '77', '78', '79'}
CH_AREA_CODES = {
    '44': 'Zürich', '31': 'Bern', '21': 'Lausanne', '22': 'Genève', '41': 'Luzern',
    '61': 'Basel', '52': 'Winterthur', '71': 'St. Gallen', '32': 'Biel/Bienne', '33': 'Thun',
    '34': 'Burgdorf', '56': 'Baden', '62': 'Olten', '81': 'Chur', '91': 'Lugano',
    '24': 'Yverdon-les-Bains', '26': 'Fribourg', '27': 'Sitten', '55': 'Rapperswil',
}
IT_AREA_CODES = {
    '06': 'Roma', '02': 'Milano', '011': 'Torino', '055': 'Firenze', '081': 'Napoli',
    '041': 'Venezia', '051': 'Bologna', '010': 'Genova', '091': 'Palermo', '080': 'Bari',
    '070': 'Cagliari', '049': 'Padova', '045': 'Verona', '035': 'Bergamo', '030': 'Brescia',
    '040': 'Trieste', '050': 'Pisa', '075': 'Perugia', '095': 'Catania', '090': 'Messina',
}

# Simple prefix rules: checked in the order toll_free -> premium_rate -> mobile -> fixed.
SIMPLE_LINE_RULES = {
    'GB': {'toll_free': ('800', '808'), 'premium_rate': ('9',), 'mobile': ('7',), 'fixed': ('1', '2', '3')},
    'FR': {'toll_free': ('800',), 'mobile': ('6', '7'), 'voip': ('9',), 'fixed': ('1', '2', '3', '4', '5')},
    'NL': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('6',), 'fixed': ('1', '2', '3', '4', '5', '7', '8')},
    'BE': {'toll_free': ('800',), 'mobile': ('4',), 'fixed': ('2', '3', '9')},
    'ES': {'toll_free': ('800', '900'), 'mobile': ('6', '7'), 'fixed': ('9',)},
    'PL': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('5', '6', '7', '8'), 'fixed': ('1', '2', '3', '4')},
    'SE': {'toll_free': ('20',), 'mobile': ('7',), 'fixed': ('1', '2', '3', '4', '5', '6', '8', '9')},
    'NO': {'toll_free': ('800',), 'mobile': ('4', '9'), 'fixed': ('2', '3', '5', '6', '7')},
    'RO': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('7',), 'fixed': ('2', '3', '4')},
    'CZ': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('6', '7'), 'fixed': ('2', '3', '4', '5')},
    'SK': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('4', '9'), 'fixed': ('2', '3', '5')},
    'GR': {'toll_free': ('800',), 'mobile': ('6',), 'fixed': ('2', '3', '4', '5', '7')},
    'IE': {'toll_free': ('1800',), 'mobile': ('8',), 'fixed': ('1', '2', '3', '4', '5', '6', '7', '9')},
    'PT': {'toll_free': ('800',), 'premium_rate': ('760', '808'), 'mobile': ('6', '9'), 'fixed': ('2', '3')},
    'AU': {'toll_free': ('1800', '1801'), 'mobile': ('4',), 'fixed': ('2', '3', '7', '8')},
    'IN': {'toll_free': ('1800',), 'mobile': ('6', '7', '8', '9'), 'fixed': ('1', '2', '3', '4', '5')},
    'TR': {'toll_free': ('800',), 'mobile': ('5',), 'fixed': ('2', '3', '4')},
    'RU': {'toll_free': ('800',), 'mobile': ('9',), 'fixed': ('3', '4', '8')},
    'KZ': {'toll_free': ('800',), 'mobile': ('70', '77'), 'fixed': ('7',)},
    'HU': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('20', '30', '31', '50', '70'), 'fixed': ('1', '2', '3', '4', '5', '6', '7', '8', '9')},
    'JP': {'toll_free': ('120', '800', '0120'), 'mobile': ('70', '80', '90'), 'fixed': ('1', '2', '3', '4', '5', '6', '7', '8', '9')},
    'BR': {'toll_free': ('800',), 'mobile': ('9',), 'fixed': ('1', '2', '3', '4', '5')},
    'MX': {'toll_free': ('800',), 'mobile': ('1',), 'fixed': ('2', '3', '4', '5', '6', '7', '8', '9')},
    'ZA': {'toll_free': ('800',), 'premium_rate': ('900',), 'mobile': ('6', '7', '8'), 'fixed': ('1', '2', '3', '4', '5')},
}

REGION_TABLES = {
    'GB': {
        '20': 'London', '121': 'Birmingham', '131': 'Edinburgh', '141': 'Glasgow', '151': 'Liverpool',
        '161': 'Manchester', '113': 'Leeds', '114': 'Sheffield', '115': 'Nottingham', '116': 'Leicester',
        '117': 'Bristol', '191': 'Newcastle upon Tyne', '1865': 'Oxford', '1223': 'Cambridge',
        '1224': 'Aberdeen', '1382': 'Dundee', '1482': 'Kingston upon Hull', '29': 'Cardiff',
        '28': 'Belfast', '1792': 'Swansea', '1633': 'Newport', '2380': 'Southampton', '2381': 'Southampton',
        '2382': 'Southampton', '2383': 'Southampton', '2384': 'Southampton', '2385': 'Southampton',
        '2386': 'Southampton', '2387': 'Southampton', '2388': 'Southampton', '2389': 'Southampton',
    },
    'NL': {
        '20': 'Amsterdam', '10': 'Rotterdam', '70': 'Den Haag', '30': 'Utrecht', '40': 'Eindhoven',
        '50': 'Groningen', '43': 'Maastricht', '24': 'Nijmegen', '71': 'Leiden',
        '73': "'s-Hertogenbosch", '33': 'Amersfoort', '58': 'Leeuwarden', '53': 'Enschede',
    },
    'TR': {
        '212': 'İstanbul (European side)', '216': 'İstanbul (Asian side)', '312': 'Ankara', '232': 'İzmir',
        '224': 'Bursa', '322': 'Adana', '332': 'Konya', '342': 'Gaziantep', '324': 'Mersin',
        '352': 'Kayseri', '262': 'Kocaeli', '258': 'Denizli', '272': 'Afyonkarahisar',
    },
    'FR': {'1': 'Paris'},
    'ES': {'91': 'Madrid', '93': 'Barcelona', '96': 'Valencia', '95': 'Sevilla / Málaga area'},
    'AU': {'2': 'Sydney', '3': 'Melbourne', '7': 'Brisbane', '8': 'Perth / Adelaide area'},
}

NANP_TOLLFREE = {'800', '833', '844', '855', '866', '877', '888'}
NANP_REGIONS = {
    '202': 'Washington, DC', '203': 'Connecticut', '205': 'Birmingham, AL', '206': 'Seattle, WA',
    '207': 'Maine', '208': 'Idaho', '209': 'Stockton, CA', '210': 'San Antonio, TX',
    '212': 'New York, NY', '213': 'Los Angeles, CA', '214': 'Dallas, TX', '215': 'Philadelphia, PA',
    '216': 'Cleveland, OH', '217': 'Springfield, IL', '218': 'Duluth, MN', '219': 'Gary, IN',
    '224': 'Evanston, IL', '225': 'Baton Rouge, LA', '228': 'Gulfport, MS', '229': 'Albany, GA',
    '231': 'Traverse City, MI', '234': 'Akron, OH', '239': 'Fort Myers, FL', '240': 'Maryland',
    '248': 'Troy, MI', '251': 'Mobile, AL', '252': 'Greenville, NC', '253': 'Tacoma, WA',
    '254': 'Waco, TX', '256': 'Huntsville, AL', '260': 'Fort Wayne, IN', '262': 'Kenosha, WI',
    '267': 'Philadelphia, PA', '269': 'Kalamazoo, MI', '270': 'Bowling Green, KY', '272': 'Scranton, PA',
    '276': 'Virginia', '281': 'Houston, TX', '301': 'Maryland', '302': 'Delaware', '303': 'Denver, CO',
    '304': 'West Virginia', '305': 'Miami, FL', '307': 'Wyoming', '308': 'Grand Island, NE',
    '309': 'Peoria, IL', '310': 'Los Angeles, CA', '312': 'Chicago, IL', '313': 'Detroit, MI',
    '314': 'St. Louis, MO', '315': 'Syracuse, NY', '316': 'Wichita, KS', '317': 'Indianapolis, IN',
    '318': 'Shreveport, LA', '319': 'Cedar Rapids, IA', '320': 'St. Cloud, MN', '321': 'Orlando, FL',
    '323': 'Los Angeles, CA', '325': 'Abilene, TX', '330': 'Akron, OH', '331': 'Aurora, IL',
    '334': 'Montgomery, AL', '336': 'Greensboro, NC', '337': 'Lafayette, LA', '339': 'Boston, MA',
    '346': 'Houston, TX', '347': 'New York, NY', '351': 'Lowell, MA', '352': 'Gainesville, FL',
    '360': 'Bellingham, WA', '361': 'Corpus Christi, TX', '364': 'Bowling Green, KY', '380': 'Columbus, OH',
    '385': 'Salt Lake City, UT', '386': 'Daytona Beach, FL', '401': 'Providence, RI', '402': 'Omaha, NE',
    '404': 'Atlanta, GA', '405': 'Oklahoma City, OK', '406': 'Montana', '407': 'Orlando, FL',
    '408': 'San Jose, CA', '409': 'Beaumont, TX', '410': 'Baltimore, MD', '412': 'Pittsburgh, PA',
    '413': 'Springfield, MA', '414': 'Milwaukee, WI', '415': 'San Francisco, CA', '417': 'Springfield, MO',
    '419': 'Toledo, OH', '423': 'Chattanooga, TN', '424': 'Los Angeles, CA', '425': 'Bellevue, WA',
    '430': 'Tyler, TX', '432': 'Midland, TX', '434': 'Charlottesville, VA', '435': 'Utah',
    '440': 'Cleveland, OH', '442': 'Oceanside, CA', '443': 'Baltimore, MD', '469': 'Dallas, TX',
    '470': 'Atlanta, GA', '475': 'New Haven, CT', '478': 'Macon, GA', '479': 'Fayetteville, AR',
    '480': 'Phoenix, AZ', '484': 'Allentown, PA', '501': 'Little Rock, AR', '502': 'Louisville, KY',
    '503': 'Portland, OR', '504': 'New Orleans, LA', '505': 'Albuquerque, NM', '507': 'Rochester, MN',
    '508': 'Worcester, MA', '509': 'Spokane, WA', '510': 'Oakland, CA', '512': 'Austin, TX',
    '513': 'Cincinnati, OH', '515': 'Des Moines, IA', '516': 'Long Island, NY', '517': 'Lansing, MI',
    '518': 'Albany, NY', '520': 'Tucson, AZ', '530': 'Redding, CA', '540': 'Roanoke, VA',
    '541': 'Eugene, OR', '551': 'Hackensack, NJ', '559': 'Fresno, CA', '561': 'West Palm Beach, FL',
    '562': 'Long Beach, CA', '563': 'Dubuque, IA', '567': 'Toledo, OH', '570': 'Scranton, PA',
    '571': 'Arlington, VA', '573': 'Columbia, MO', '574': 'South Bend, IN', '580': 'Lawton, OK',
    '585': 'Rochester, NY', '586': 'Warren, MI', '601': 'Jackson, MS', '602': 'Phoenix, AZ',
    '603': 'New Hampshire', '605': 'Sioux Falls, SD', '606': 'Ashland, KY', '607': 'Binghamton, NY',
    '608': 'Madison, WI', '609': 'Trenton, NJ', '610': 'Allentown, PA', '612': 'Minneapolis, MN',
    '614': 'Columbus, OH', '615': 'Nashville, TN', '616': 'Grand Rapids, MI', '617': 'Boston, MA',
    '618': 'Belleville, IL', '619': 'San Diego, CA', '620': 'Wichita, KS', '623': 'Phoenix, AZ',
    '626': 'Pasadena, CA', '628': 'San Francisco, CA', '630': 'Aurora, IL', '631': 'Long Island, NY',
    '636': 'St. Louis, MO', '640': 'New Jersey', '641': 'Mason City, IA', '646': 'New York, NY',
    '650': 'San Mateo, CA', '651': 'St. Paul, MN', '657': 'Anaheim, CA', '660': 'Sedalia, MO',
    '661': 'Bakersfield, CA', '669': 'San Jose, CA', '678': 'Atlanta, GA', '681': 'West Virginia',
    '682': 'Fort Worth, TX', '701': 'North Dakota', '702': 'Las Vegas, NV', '703': 'Arlington, VA',
    '704': 'Charlotte, NC', '706': 'Augusta, GA', '707': 'Santa Rosa, CA', '708': 'Chicago, IL',
    '712': 'Sioux City, IA', '713': 'Houston, TX', '714': 'Anaheim, CA', '715': 'Eau Claire, WI',
    '716': 'Buffalo, NY', '717': 'Harrisburg, PA', '718': 'New York, NY', '719': 'Colorado Springs, CO',
    '720': 'Denver, CO', '724': 'New Castle, PA', '725': 'Las Vegas, NV', '727': 'St. Petersburg, FL',
    '730': 'Illinois', '731': 'Jackson, TN', '732': 'New Brunswick, NJ', '734': 'Ann Arbor, MI',
    '737': 'Austin, TX', '740': 'Columbus, OH', '747': 'Los Angeles, CA', '754': 'Fort Lauderdale, FL',
    '757': 'Virginia Beach, VA', '760': 'Palm Springs, CA', '762': 'Augusta, GA', '765': 'Muncie, IN',
    '769': 'Jackson, MS', '770': 'Atlanta, GA', '772': 'Port St. Lucie, FL', '773': 'Chicago, IL',
    '774': 'Worcester, MA', '775': 'Reno, NV', '779': 'Rockford, IL', '781': 'Boston, MA',
    '785': 'Topeka, KS', '786': 'Miami, FL', '801': 'Salt Lake City, UT', '802': 'Vermont',
    '803': 'Columbia, SC', '804': 'Richmond, VA', '805': 'Ventura, CA', '806': 'Amarillo, TX',
    '808': 'Honolulu, HI', '810': 'Flint, MI', '812': 'Evansville, IN', '813': 'Tampa, FL',
    '814': 'Erie, PA', '815': 'Rockford, IL', '816': 'Kansas City, MO', '817': 'Fort Worth, TX',
    '818': 'Los Angeles, CA', '828': 'Asheville, NC', '830': 'New Braunfels, TX', '831': 'Salinas, CA',
    '832': 'Houston, TX', '843': 'Charleston, SC', '845': 'New York', '847': 'Arlington Heights, IL',
    '848': 'New Brunswick, NJ', '850': 'Tallahassee, FL', '856': 'Camden, NJ', '857': 'Boston, MA',
    '858': 'San Diego, CA', '859': 'Lexington, KY', '860': 'Hartford, CT', '862': 'Newark, NJ',
    '863': 'Lakeland, FL', '864': 'Greenville, SC', '865': 'Knoxville, TN', '870': 'Jonesboro, AR',
    '872': 'Chicago, IL', '878': 'Pittsburgh, PA', '901': 'Memphis, TN', '903': 'Tyler, TX',
    '904': 'Jacksonville, FL', '906': 'Marquette, MI', '907': 'Alaska', '908': 'Elizabeth, NJ',
    '909': 'San Bernardino, CA', '910': 'Fayetteville, NC', '912': 'Savannah, GA', '913': 'Kansas City, KS',
    '914': 'Yonkers, NY', '915': 'El Paso, TX', '916': 'Sacramento, CA', '917': 'New York, NY',
    '918': 'Tulsa, OK', '919': 'Raleigh, NC', '920': 'Green Bay, WI', '925': 'Concord, CA',
    '928': 'Flagstaff, AZ', '929': 'New York, NY', '930': 'Indiana', '931': 'Clarksville, TN',
    '936': 'Huntsville, TX', '937': 'Dayton, OH', '940': 'Denton, TX', '941': 'Sarasota, FL',
    '947': 'Troy, MI', '949': 'Irvine, CA', '951': 'Riverside, CA', '952': 'Bloomington, MN',
    '954': 'Fort Lauderdale, FL', '956': 'Laredo, TX', '970': 'Fort Collins, CO', '971': 'Portland, OR',
    '972': 'Dallas, TX', '973': 'Newark, NJ', '978': 'Lowell, MA', '979': 'Bryan, TX',
    '980': 'Charlotte, NC', '984': 'Raleigh, NC', '985': 'Houma, LA', '989': 'Saginaw, MI',
    '403': 'Calgary, AB', '416': 'Toronto, ON', '418': 'Québec, QC', '431': 'Manitoba',
    '437': 'Toronto, ON', '438': 'Montréal, QC', '450': 'Montréal area, QC', '506': 'New Brunswick',
    '514': 'Montréal, QC', '519': 'London, ON', '548': 'Kitchener, ON', '579': 'Gatineau, QC',
    '581': 'Québec, QC', '587': 'Alberta', '604': 'Vancouver, BC', '613': 'Ottawa, ON',
    '639': 'Saskatchewan', '647': 'Toronto, ON', '672': 'British Columbia', '705': 'Sudbury, ON',
    '709': 'Newfoundland and Labrador', '778': 'Vancouver, BC', '780': 'Edmonton, AB',
    '782': 'Nova Scotia', '807': 'Thunder Bay, ON', '819': 'Gatineau, QC', '825': 'Alberta',
    '867': 'Yukon / NWT / Nunavut', '873': 'Québec, QC', '902': 'Nova Scotia', '905': 'Toronto area, ON',
}
CA_AREA_CODES = {
    '204', '226', '236', '249', '250', '257', '263', '289', '306', '343', '354', '365', '367',
    '368', '382', '387', '403', '416', '418', '428', '431', '437', '438', '450', '468', '474',
    '506', '514', '519', '548', '579', '581', '584', '587', '604', '613', '639', '647', '672',
    '683', '705', '709', '742', '753', '778', '780', '782', '807', '819', '825', '867', '873',
    '879', '902', '905',
}


def _digits_group(text: str, size: int = 3) -> str:
    return ' '.join(text[i:i + size] for i in range(0, len(text), size))


def _lookup_region(table: dict, nsn: str, max_len: int = 5):
    for length in range(min(max_len, len(nsn)), 0, -1):
        prefix = nsn[:length]
        if prefix in table:
            return prefix, table[prefix]
    return '', ''


def _classify_de(nsn: str) -> dict:
    r = {'ndc': '', 'lineType': 'unknown', 'carrier': '', 'carrierBasis': '', 'region': '', 'regionBasis': ''}
    if len(nsn) < 3:
        return r
    p2, p3 = nsn[:2], nsn[:3]
    if p2 in ('15', '16', '17'):
        r['ndc'] = p3
        r['lineType'] = 'mobile'
        carrier = DE_MOBILE_CARRIERS.get(p3, '')
        if carrier:
            r['carrier'] = carrier
            r['carrierBasis'] = 'mobile prefix 0' + p3 + ' (offline estimate)'
        return r
    if p3 == '800':
        r['ndc'] = '800'; r['lineType'] = 'toll_free'; return r
    if p3 == '900':
        r['ndc'] = '900'; r['lineType'] = 'premium_rate'; return r
    if p3 in ('700', '137', '180'):
        r['ndc'] = p3; r['lineType'] = 'special'; return r
    if p2 == '32':
        r['ndc'] = '32'; r['lineType'] = 'voip'; return r
    ndc, city = _lookup_region(DE_AREA_CODES, nsn, 5)
    if ndc:
        r['ndc'] = ndc
        r['lineType'] = 'fixed_line'
        r['region'] = city
        r['regionBasis'] = 'area code 0' + ndc + ' (offline table)'
        return r
    if nsn[0] in '23456789':
        r['lineType'] = 'fixed_line'
    return r


def _classify_phone(iso: str, code: str, nsn: str) -> dict:
    r = {'ndc': '', 'lineType': 'unknown', 'carrier': '', 'carrierBasis': '', 'region': '', 'regionBasis': ''}
    if not nsn:
        return r
    if iso == 'DE':
        return _classify_de(nsn)

    if iso in ('US', 'CA'):
        area = nsn[:3]
        if area in NANP_TOLLFREE:
            r['ndc'] = area; r['lineType'] = 'toll_free'
        elif area == '900':
            r['ndc'] = area; r['lineType'] = 'premium_rate'
        elif len(nsn) >= 10:
            r['ndc'] = area; r['lineType'] = 'fixed_or_mobile'
        if area in NANP_REGIONS:
            r['region'] = NANP_REGIONS[area]
            r['regionBasis'] = 'area code ' + area + ' (offline table)'
        return r

    if iso == 'AT':
        p3 = nsn[:3]
        if p3 in AT_MOBILE_PREFIXES:
            r['ndc'] = p3; r['lineType'] = 'mobile'; return r
        if nsn.startswith('800'):
            r['ndc'] = '800'; r['lineType'] = 'toll_free'; return r
        if nsn.startswith('900'):
            r['ndc'] = '900'; r['lineType'] = 'premium_rate'; return r
        r['lineType'] = 'fixed_line'
        ndc, city = _lookup_region(AT_AREA_CODES, nsn, 4)
        if ndc:
            r['ndc'] = ndc; r['region'] = city
            r['regionBasis'] = 'area code 0' + ndc + ' (offline table)'
        return r

    if iso == 'CH':
        p2 = nsn[:2]
        if p2 in CH_MOBILE_PREFIXES:
            r['ndc'] = p2; r['lineType'] = 'mobile'; return r
        if nsn.startswith('800'):
            r['ndc'] = '800'; r['lineType'] = 'toll_free'; return r
        if nsn.startswith('900'):
            r['ndc'] = '900'; r['lineType'] = 'premium_rate'; return r
        r['lineType'] = 'fixed_line'
        ndc, city = _lookup_region(CH_AREA_CODES, nsn, 2)
        if ndc:
            r['ndc'] = ndc; r['region'] = city
            r['regionBasis'] = 'area code 0' + ndc + ' (offline table)'
        return r

    if iso == 'IT':
        if nsn[0] == '3':
            r['ndc'] = nsn[:3]; r['lineType'] = 'mobile'; return r
        if nsn.startswith('800'):
            r['ndc'] = '800'; r['lineType'] = 'toll_free'; return r
        if nsn.startswith('892'):
            r['ndc'] = '892'; r['lineType'] = 'premium_rate'; return r
        if nsn[0] == '0':
            r['lineType'] = 'fixed_line'
            ndc, city = _lookup_region(IT_AREA_CODES, nsn, 4)
            if ndc:
                r['ndc'] = ndc; r['region'] = city
                r['regionBasis'] = 'area code 0' + ndc[1:] + ' (offline table)'
        return r

    if iso == 'DK':
        r['lineType'] = 'fixed_or_mobile'
        return r

    rule = SIMPLE_LINE_RULES.get(iso)
    if rule:
        for kind in ('toll_free', 'premium_rate', 'mobile', 'voip', 'fixed'):
            for prefix in rule.get(kind, ()):
                if nsn.startswith(prefix):
                    r['lineType'] = kind
                    break
            if r['lineType'] != 'unknown':
                break
        if r['lineType'] == 'mobile' and iso == 'HU':
            r['ndc'] = nsn[:2]
        if iso == 'HU' and nsn.startswith('1'):
            r['region'] = 'Budapest'
            r['regionBasis'] = 'area code 01 (offline table)'

    table = REGION_TABLES.get(iso)
    if table and not r['region']:
        ndc, city = _lookup_region(table, nsn, 4)
        if ndc and city:
            r['region'] = city
            r['regionBasis'] = 'area code 0' + ndc + ' (offline table)'
    return r


def _format_phone(iso: str, code: str, nsn: str, ndc: str):
    sub = nsn[len(ndc):] if ndc and nsn.startswith(ndc) else nsn
    if iso in ('US', 'CA') and len(nsn) == 10:
        return ('(%s) %s-%s' % (nsn[:3], nsn[3:6], nsn[6:]), '+%s %s %s %s' % (code, nsn[:3], nsn[3:6], nsn[6:]))
    if iso in ('DE', 'AT', 'CH') and ndc:
        return '0' + ndc + ' ' + sub, '+%s %s %s' % (code, ndc, sub)
    if iso == 'IT':
        return nsn, '+%s %s' % (code, _digits_group(nsn, 3))
    if iso == 'GB' and len(nsn) == 10:
        return '0' + nsn[:4] + ' ' + nsn[4:], '+%s %s %s' % (code, nsn[:4], nsn[4:])
    if ndc:
        return '0' + ndc + ' ' + sub, '+%s %s %s' % (code, ndc, sub)
    return '0' + nsn, '+%s %s' % (code, _digits_group(nsn, 3))


def _phone_pivots(info: dict) -> list:
    if not info.get('e164') or not info.get('countryCode'):
        return []
    digits = info['e164'].lstrip('+')
    iso = (info.get('iso') or 'us').lower()
    intl = info.get('international') or info['e164']
    nat = info.get('national') or intl
    e164 = info['e164']
    q = lambda v: quote(v, safe='')
    lookups = [
        {'label': 'Truecaller', 'url': 'https://www.truecaller.com/search/%s/%s' % (iso, digits)},
        {'label': 'Sync.me', 'url': 'https://sync.me/search/?number=' + digits},
        {'label': 'WhatsApp (wa.me)', 'url': 'https://wa.me/' + digits},
        {'label': 'Telegram (+phone)', 'url': 'https://t.me/+' + digits},
        {'label': 'Epieos', 'url': 'https://epieos.com/'},
        {'label': 'Das Telefonbuch', 'url': 'https://www.dastelefonbuch.de/?kw=' + q(nat)},
        {'label': 'DasÖrtliche', 'url': 'https://www.dasoertliche.de/?kw=' + q(nat)},
        {'label': '11880.com', 'url': 'https://www.11880.com/suche/' + q(nat)},
        {'label': 'Tellows (spam score)', 'url': 'https://www.tellows.de/num/' + digits},
    ]
    search = [
        {'label': 'Google · ' + intl, 'url': 'https://www.google.com/search?q=' + q('"' + intl + '"')},
        {'label': 'Bing · ' + intl, 'url': 'https://www.bing.com/search?q=' + q('"' + intl + '"')},
        {'label': 'DuckDuckGo · ' + intl, 'url': 'https://duckduckgo.com/?q=' + q('"' + intl + '"')},
        {'label': 'Yandex · ' + intl, 'url': 'https://yandex.com/search/?text=' + q('"' + intl + '"')},
    ]
    if nat and nat != intl:
        search.append({'label': 'Google · national format', 'url': 'https://www.google.com/search?q=' + q('"' + nat + '"')})
        search.append({'label': 'Bing · national format', 'url': 'https://www.bing.com/search?q=' + q('"' + nat + '"')})
    search.append({'label': 'Google · E.164', 'url': 'https://www.google.com/search?q=' + q('"' + e164 + '"')})
    return [{'group': 'Phone lookups', 'links': lookups}, {'group': 'Web search', 'links': search}]


def parse_phone(raw: str, country_iso: str = 'DE') -> dict:
    s = str(raw or '').strip()
    out = {
        'input': s, 'e164': '', 'valid': False, 'possible': False, 'reason': '',
        'countryCode': '', 'iso': '', 'country': '', 'national': '', 'international': '',
        'ndc': '', 'subscriber': '', 'nsn': '', 'nsnLength': 0,
        'lineType': 'unknown', 'lineLabel': 'Unknown', 'carrier': '', 'carrierBasis': '',
        'region': '', 'regionBasis': '', 'pivots': [],
    }
    if not s or len(s) > 32 or not PHONE_INPUT_RE.match(s):
        out['reason'] = 'Not a recognisable phone number'
        return out
    d = re.sub(r'\D', '', s)
    if len(d) < 5:
        out['reason'] = 'Too few digits for a phone number'
        return out
    compact = re.sub(r'[\s().\-/]', '', s)
    intl_input = s.startswith('+') or compact.startswith('00')
    if intl_input:
        if d.startswith('00'):
            d = d[2:]
        digits = d
    else:
        cc_def = COUNTRY_DIAL_CODES.get(str(country_iso or 'DE').upper(), '49')
        if cc_def == '1':
            digits = d if (len(d) == 11 and d.startswith('1')) else '1' + d
        elif cc_def == '39':
            digits = '39' + d
        else:
            digits = cc_def + d.lstrip('0')
    if not digits:
        out['reason'] = 'No digits in number'
        return out
    code = next((c for c in CALLING_CODES_BY_LEN if digits.startswith(c)), '')
    if not code:
        out['reason'] = 'Unknown country calling code'
        out['possible'] = len(digits) >= 8
        return out
    nsn = digits[len(code):]
    iso, country = CALLING_CODES[code]
    if code == '1':
        if nsn[:3] in CA_AREA_CODES:
            iso, country = 'CA', 'Canada'
        else:
            iso, country = 'US', 'United States'
    elif code == '7':
        if nsn[:1] in ('6', '7'):
            iso, country = 'KZ', 'Kazakhstan'
        else:
            iso, country = 'RU', 'Russia'
    out.update({
        'countryCode': code, 'iso': iso, 'country': country, 'nsn': nsn,
        'nsnLength': len(nsn), 'e164': '+' + digits, 'subscriber': nsn,
        'possible': 4 <= len(nsn) <= 14 and len(digits) <= 15,
    })
    lo, hi = NSN_LENGTHS.get(code, (6, 12))
    if code in ('1', '7'):
        lo, hi = 10, 10
    if len(nsn) < lo or len(nsn) > hi:
        out['reason'] = 'National number has %d digit%s; expected %d–%d for %s' % (
            len(nsn), '' if len(nsn) == 1 else 's', lo, hi, country)
    elif not out['possible']:
        out['reason'] = 'Number is outside the E.164 limits'
    else:
        out['valid'] = True
    out.update(_classify_phone(iso, code, nsn))
    if out['valid'] and iso == 'DE' and out['lineType'] == 'mobile' and not (10 <= len(nsn) <= 11):
        out['valid'] = False
        out['reason'] = 'German mobile numbers have 10–11 digits after +49 (got %d)' % len(nsn)
    out['lineLabel'] = LINE_LABELS.get(out['lineType'], 'Unknown')
    if out['ndc'] and nsn.startswith(out['ndc']):
        out['subscriber'] = nsn[len(out['ndc']):]
    out['national'], out['international'] = _format_phone(iso, code, nsn, out['ndc'])
    out['pivots'] = _phone_pivots(out)
    return out


def _bing_rss(query: str):
    """Fetch Bing's RSS result feed; returns (items, error)."""
    r = _http_get(BING_RSS_URL + quote(query, safe=''), headers={
        'Accept': 'application/rss+xml, application/xml;q=0.9, */*;q=0.5',
    })
    if r['code'] == 0:
        return None, 'Network error — ' + (r.get('error') or 'no response')
    if r['code'] != 200:
        return None, 'Bing returned HTTP %d' % r['code']
    body = r['body'] or ''
    if _is_challenge(body) or '<rss' not in body.lower():
        return None, 'Bing returned an unexpected page'
    items = []
    for raw_item in re.findall(r'<item>(.*?)</item>', body, re.S | re.I):
        def pick(tag, chunk=raw_item):
            m = re.search(r'<%s>(.*?)</%s>' % (tag, tag), chunk, re.S | re.I)
            if not m:
                return ''
            txt = re.sub(r'<!\[CDATA\[(.*?)\]\]>', lambda mm: mm.group(1), m.group(1), flags=re.S)
            txt = re.sub(r'<[^>]+>', ' ', txt)
            return re.sub(r'\s+', ' ', html.unescape(txt)).strip()
        title, link, desc = pick('title'), pick('link'), pick('description')
        if not title and not link:
            continue
        items.append({'title': title, 'url': link, 'snippet': desc})
    return items, ''


def scan_phone_mentions(info: dict) -> dict:
    """Search the public web (Bing RSS) for pages that actually contain the number."""
    checked = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    result = {'status': 'unknown', 'mentions': [], 'reason': '', 'checkedAt': checked}
    e164 = info.get('e164') or ''
    if not info.get('valid') or not e164:
        result['status'] = 'invalid'
        result['reason'] = info.get('reason') or 'Invalid number'
        return result
    needles = [x for x in (
        e164.lstrip('+'),
        re.sub(r'\D', '', info.get('national') or ''),
        re.sub(r'\D', '', info.get('nsn') or ''),
    ) if len(x) >= 7]
    queries = []
    for value in (info.get('international'), info.get('national'), e164):
        if value and ('"' + value + '"') not in queries:
            queries.append('"' + value + '"')
    mentions, seen, errors = [], set(), []
    ok_queries = 0
    for query in queries[:3]:
        items, err = _bing_rss(query)
        if err:
            errors.append(err)
            continue
        ok_queries += 1
        for it in items or []:
            url = it.get('url') or ''
            if not url or url in seen:
                continue
            hay = re.sub(r'\D', '', (it.get('title') or '') + ' ' + (it.get('snippet') or '') + ' ' + url)
            if not any(n in hay for n in needles):
                continue
            seen.add(url)
            try:
                source = urlparse(url).netloc.replace('www.', '')
            except Exception:
                source = ''
            mentions.append({'title': it.get('title') or url, 'url': url, 'snippet': it.get('snippet') or '', 'source': source})
            if len(mentions) >= 12:
                break
        if len(mentions) >= 12:
            break
    result['mentions'] = mentions
    if mentions:
        result['status'] = 'found'
        result['reason'] = '%d public web mention%s (Bing)' % (len(mentions), '' if len(mentions) == 1 else 's')
    elif ok_queries == 0 and errors:
        result['status'] = 'unknown'
        result['reason'] = errors[0]
    else:
        result['status'] = 'not_found'
        result['reason'] = 'No public web page mentioning this number in Bing results'
        if errors:
            result['reason'] += ' (some queries failed: %s)' % errors[0]
    return result


def scan_phone(number: str, country: str = 'DE', include_web: bool = True) -> dict:
    info = parse_phone(number, country)
    payload = dict(info)
    checked = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    payload['checkedAt'] = checked
    payload['cached'] = False
    if not info.get('valid'):
        payload['web'] = {
            'status': 'invalid', 'mentions': [],
            'reason': info.get('reason') or 'Invalid number', 'checkedAt': checked,
        }
        return payload
    if not include_web:
        payload['web'] = {
            'status': 'unknown', 'mentions': [],
            'reason': 'Web mention lookup skipped', 'checkedAt': checked,
        }
        return payload
    key = info['e164']
    web = None
    with PHONE_CACHE_LOCK:
        hit = PHONE_CACHE.get(key)
        if hit and (time.time() - hit[0]) < PHONE_CACHE_TTL:
            web = dict(hit[1])
            web['mentions'] = list(hit[1].get('mentions') or [])
            payload['cached'] = True
    if web is None:
        web = scan_phone_mentions(info)
        with PHONE_CACHE_LOCK:
            if len(PHONE_CACHE) > 400:
                cutoff = time.time() - PHONE_CACHE_TTL
                for stale in [k for k, v in PHONE_CACHE.items() if v[0] < cutoff]:
                    PHONE_CACHE.pop(stale, None)
            PHONE_CACHE[key] = (time.time(), dict(web))
    payload['web'] = web
    return payload


# =====================================================================
#  Vault helpers + HTTP server
# =====================================================================
def list_markdown(vault: Path) -> list[Path]:
    if not vault.is_dir():
        return []
    return sorted(p for p in vault.iterdir() if p.is_file() and p.suffix.lower() == '.md' and not p.name.startswith('.'))


class LeakedWikiServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'

    def __init__(self, addr, handler, vault_dir: Path, app_dir: Path):
        self.vault_dir = Path(vault_dir).resolve()
        self.app_dir = Path(app_dir).resolve()
        self.trash_dir = self.vault_dir / '.trash'
        self.vault_dir.mkdir(parents=True, exist_ok=True)
        super().__init__(addr, handler)

    def handle_error(self, request, client_address):
        # Browsers routinely reset idle keep-alive sockets; keep the console clean.
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError)):
            return
        super().handle_error(request, client_address)


class LeakedWikiHandler(SimpleHTTPRequestHandler):
    server_version = 'LeakedWiki/1.1'
    protocol_version = 'HTTP/1.1'

    # ---------- headers / logging ----------
    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        if self.path.startswith('/api/'):
            self.send_header('Cache-Control', 'no-store')
        elif self.path.endswith(('.html', '.js', '.css', '.json')) or self.path in ('/', ''):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *args):
        text = fmt % args
        try:
            status = int(args[1]) if len(args) > 1 else 200
        except Exception:
            status = 200
        if '/api/' in text or status >= 400:
            sys.stderr.write('  [%s] %s\n' % (time.strftime('%H:%M:%S'), text))

    # ---------- helpers ----------
    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.close_connection = True
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        if PUBLIC_SCAN:
            origin = self._allowed_cors_origin()
            if origin:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _allowed_cors_origin(self) -> str:
        if not PUBLIC_SCAN:
            return ''
        origin = (self.headers.get('Origin') or '').strip()
        if not origin:
            return ''
        if '*' in PUBLIC_ORIGINS:
            return '*'
        return origin if origin in PUBLIC_ORIGINS else ''

    def _rate_limit_ok(self) -> bool:
        forwarded = (self.headers.get('X-Forwarded-For') or '').split(',')[0].strip()
        ip = forwarded or (self.client_address[0] if self.client_address else 'unknown')
        now = time.time()
        with PUBLIC_RATE_LOCK:
            hits = [t for t in PUBLIC_RATE.get(ip, []) if now - t < PUBLIC_RATE_WINDOW]
            if len(hits) >= PUBLIC_RATE_MAX:
                PUBLIC_RATE[ip] = hits
                self._send_json(429, {'error': 'Rate limit exceeded — slow down and try again later'})
                return False
            hits.append(now)
            PUBLIC_RATE[ip] = hits
            if len(PUBLIC_RATE) > 4000:
                for key in [k for k, v in PUBLIC_RATE.items() if not v or now - v[-1] > PUBLIC_RATE_WINDOW]:
                    PUBLIC_RATE.pop(key, None)
        return True

    def _read_json(self):
        length_raw = self.headers.get('Content-Length', '0')
        try:
            length = int(length_raw)
        except ValueError:
            raise ValueError('Invalid Content-Length')
        if length < 0 or length > MAX_BODY:
            raise ValueError('Request body too large')
        raw = self.rfile.read(length) if length else b''
        try:
            data = json.loads(raw.decode('utf-8'))
        except Exception:
            raise ValueError('Request body is not valid JSON')
        if not isinstance(data, dict):
            raise ValueError('JSON object expected')
        return data

    def _host_ok(self) -> bool:
        host = (self.headers.get('Host') or '').strip()
        if not host:
            return True
        hostname = host.rsplit(':', 1)[0] if (':' in host and not host.endswith(']')) else host
        return hostname in ALLOWED_HOSTS

    def _origin_ok(self) -> bool:
        origin = (self.headers.get('Origin') or '').strip()
        if not origin:
            return True
        port = self.server.server_address[1]
        return origin in {f'http://127.0.0.1:{port}', f'http://localhost:{port}'}

    def _safe_name(self, name) -> str | None:
        if not isinstance(name, str):
            return None
        if name != name.strip() or not NAME_RE.match(name):
            return None
        stem = name[:-3]
        if not stem or stem.startswith('.') or stem.endswith('.') or stem.endswith(' '):
            return None
        if stem.split('.')[0].upper() in RESERVED_NAMES:
            return None
        return name

    def _vault_path(self, name: str) -> Path:
        path = (self.server.vault_dir / name).resolve()
        if path.parent != self.server.vault_dir:
            raise ValueError('Path escapes vault')
        return path

    def _api_guard(self) -> bool:
        if PUBLIC_SCAN:
            return True
        if not self._host_ok():
            self._send_json(403, {'error': 'Host not allowed'})
            return False
        return True

    def _scan_guard(self) -> bool:
        if PUBLIC_SCAN:
            origin = (self.headers.get('Origin') or '').strip()
            if origin and '*' not in PUBLIC_ORIGINS and origin not in PUBLIC_ORIGINS:
                self._send_json(403, {'error': 'Origin not allowed'})
                return False
            return self._rate_limit_ok()
        if not self._api_guard():
            return False
        site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if site and site not in ('same-origin', 'same-site', 'none'):
            self._send_json(403, {'error': 'Cross-site scan requests are not allowed'})
            return False
        origin = self.headers.get('Origin')
        if origin and not self._origin_ok():
            self._send_json(403, {'error': 'Origin not allowed'})
            return False
        return True

    # ---------- GET ----------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith('/api/'):
            if not self._api_guard():
                return
            if path == '/api/status':
                if PUBLIC_SCAN:
                    self._send_json(200, {
                        'ok': True,
                        'app': APP_NAME,
                        'version': APP_VERSION,
                        'mode': 'scan-api',
                        'scanPlatforms': list(PLATFORMS.keys()),
                        'phoneScan': True,
                    })
                    return
                self._send_json(200, {
                    'ok': True,
                    'app': APP_NAME,
                    'version': APP_VERSION,
                    'mode': 'disk',
                    'vault': str(self.server.vault_dir),
                    'notes': len(list_markdown(self.server.vault_dir)),
                    'scanPlatforms': list(PLATFORMS.keys()),
                    'phoneScan': True,
                })
                return
            if path == '/api/notes':
                if PUBLIC_SCAN:
                    self._send_json(404, {'error': 'Vault API is disabled in public scan mode'})
                    return
                files = []
                for file in list_markdown(self.server.vault_dir):
                    try:
                        content = file.read_text(encoding='utf-8', errors='replace')
                    except OSError:
                        continue
                    files.append({'name': file.name, 'content': content})
                self._send_json(200, {'files': files})
                return
            if path == '/api/scan/username':
                if not self._scan_guard():
                    return
                qs = parse_qs(parsed.query)
                platform = (qs.get('platform') or [''])[0].strip().lower()
                handle = (qs.get('handle') or [''])[0].strip()
                if handle.startswith('@'):
                    handle = handle[1:]
                if platform not in PLATFORMS:
                    self._send_json(400, {'error': 'Unknown platform'})
                    return
                if not HANDLE_RE.match(handle):
                    self._send_json(400, {'error': 'Invalid handle (allowed: letters, digits, dot, dash, underscore; max 40)'})
                    return
                self._send_json(200, scan_profile(platform, handle))
                return
            if path == '/api/scan/phone':
                if not self._scan_guard():
                    return
                qs = parse_qs(parsed.query)
                number = (qs.get('number') or [''])[0].strip()
                country = (qs.get('country') or ['DE'])[0].strip().upper()
                include_web = (qs.get('web') or ['1'])[0].strip().lower() not in ('0', 'false', 'no', 'off')
                if not number:
                    self._send_json(400, {'error': 'Missing number parameter'})
                    return
                if len(number) > 40 or not PHONE_INPUT_RE.match(number):
                    self._send_json(400, {'error': 'Invalid characters in phone number (allowed: digits, spaces, + ( ) . - /)'})
                    return
                if country not in COUNTRY_DIAL_CODES:
                    country = 'DE'
                self._send_json(200, scan_phone(number, country, include_web))
                return
            self._send_json(404, {'error': 'Unknown API endpoint'})
            return

        if PUBLIC_SCAN:
            self._send_json(404, {'error': 'Only the scan API is available on this host'})
            return

        # Static files: allow-list only the app shell and assets. This keeps the
        # vault, dotfiles, server.py and tooling unreachable through HTTP.
        try:
            clean = posixpath.normpath(unquote(path))
        except Exception:
            self.send_error(400, 'Bad request')
            return
        if clean == '/':
            self.path = '/index.html'
            super().do_GET()
            return
        if clean == '/index.html' or (clean.startswith(STATIC_DIRS) and '/../' not in clean + '/'):
            self.path = clean
            super().do_GET()
            return
        self.send_error(404, 'Not found')

    # ---------- POST ----------
    def do_POST(self):
        if PUBLIC_SCAN:
            self._send_json(404, {'error': 'Vault API is disabled in public scan mode'})
            return
        parsed = urlparse(self.path)
        path = parsed.path
        if not path.startswith('/api/'):
            self._send_json(404, {'error': 'Unknown API endpoint'})
            return
        if not self._api_guard():
            return
        if not self._origin_ok():
            self._send_json(403, {'error': 'Origin not allowed'})
            return
        try:
            data = self._read_json()
        except ValueError as exc:
            self._send_json(400, {'error': str(exc)})
            return

        if path == '/api/notes':
            name = self._safe_name(data.get('name'))
            content = data.get('content')
            if not name:
                self._send_json(400, {'error': 'Invalid file name'})
                return
            if not isinstance(content, str):
                self._send_json(400, {'error': 'content must be a string'})
                return
            try:
                target = self._vault_path(name)
                self.server.vault_dir.mkdir(parents=True, exist_ok=True)
                tmp = target.with_name(target.name + '.tmp-' + str(os.getpid()))
                with open(tmp, 'w', encoding='utf-8', newline='\n') as fh:
                    fh.write(content)
                os.replace(tmp, target)
            except OSError as exc:
                self._send_json(500, {'error': f'Could not write file: {exc}'})
                return
            self._send_json(200, {'ok': True, 'name': name})
            return

        if path == '/api/rename':
            source_name = self._safe_name(data.get('from'))
            target_name = self._safe_name(data.get('to'))
            if not source_name or not target_name:
                self._send_json(400, {'error': 'Invalid file name'})
                return
            try:
                source = self._vault_path(source_name)
                target = self._vault_path(target_name)
            except ValueError:
                self._send_json(400, {'error': 'Invalid path'})
                return
            if not source.is_file():
                self._send_json(404, {'error': 'Source note not found'})
                return
            same_file = source_name.lower() == target_name.lower()
            if not same_file and target.exists():
                self._send_json(409, {'error': 'Target file already exists'})
                return
            try:
                os.replace(source, target)
            except OSError as exc:
                self._send_json(500, {'error': f'Could not rename file: {exc}'})
                return
            self._send_json(200, {'ok': True, 'from': source_name, 'to': target_name})
            return

        self._send_json(404, {'error': 'Unknown API endpoint'})

    # ---------- DELETE ----------
    def do_DELETE(self):
        if PUBLIC_SCAN:
            self._send_json(404, {'error': 'Vault API is disabled in public scan mode'})
            return
        parsed = urlparse(self.path)
        if parsed.path != '/api/notes':
            self._send_json(404, {'error': 'Unknown API endpoint'})
            return
        if not self._api_guard():
            return
        if not self._origin_ok():
            self._send_json(403, {'error': 'Origin not allowed'})
            return
        name = self._safe_name((parse_qs(parsed.query).get('name') or [''])[0])
        if not name:
            self._send_json(400, {'error': 'Invalid file name'})
            return
        try:
            target = self._vault_path(name)
        except ValueError:
            self._send_json(400, {'error': 'Invalid path'})
            return
        if not target.is_file():
            self._send_json(404, {'error': 'Note not found'})
            return
        try:
            self.server.trash_dir.mkdir(parents=True, exist_ok=True)
            stamp = time.strftime('%Y%m%d-%H%M%S')
            dest = self.server.trash_dir / f'{stamp}-{name}'
            suffix = 2
            while dest.exists():
                dest = self.server.trash_dir / f'{stamp}-{suffix}-{name}'
                suffix += 1
            shutil.move(str(target), str(dest))
        except OSError as exc:
            self._send_json(500, {'error': f'Could not delete file: {exc}'})
            return
        self._send_json(200, {'ok': True, 'trashed': str(dest)})

    # ---------- OPTIONS ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Allow', 'GET, POST, DELETE, OPTIONS')
        if PUBLIC_SCAN:
            origin = self._allowed_cors_origin()
            if origin:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
                self.send_header('Access-Control-Max-Age', '600')
                self.send_header('Vary', 'Origin')
        self.send_header('Content-Length', '0')
        self.end_headers()


def main(argv=None) -> int:
    global PUBLIC_SCAN, PUBLIC_ORIGINS
    parser = argparse.ArgumentParser(description='LeakedWiki.site local server / public scan API')
    parser.add_argument('--port', type=int, default=None, help='port to listen on (default: $PORT for --public-scan, else 8765)')
    parser.add_argument('--host', default=None, help='bind address (default: 127.0.0.1, or 0.0.0.0 with --public-scan)')
    parser.add_argument('--vault', default=str(APP_DIR / 'vault'), help='folder for Markdown notes (default: ./vault)')
    parser.add_argument('--no-open', action='store_true', help='do not open the browser automatically')
    parser.add_argument('--public-scan', action='store_true',
                        help='host a stateless public scan API only: no vault/notes API, no static files, CORS allow-list, rate limit')
    parser.add_argument('--allow-origin', action='append', default=None, metavar='ORIGIN',
                        help='allowed browser Origin for --public-scan (repeatable; default: https://leakedwiki.site and https://www.leakedwiki.site)')
    args = parser.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

    if args.public_scan:
        PUBLIC_SCAN = True
        env_origins = [o.strip() for o in os.environ.get('LEAKEDWIKI_ALLOWED_ORIGINS', '').split(',') if o.strip()]
        origins = args.allow_origin if args.allow_origin else (
            env_origins or ['https://leakedwiki.site', 'https://www.leakedwiki.site'])
        PUBLIC_ORIGINS = set(origins)
        bind_host = args.host or '0.0.0.0'
        if args.port is not None:
            base_port = args.port
        else:
            try:
                base_port = int(os.environ.get('PORT', '8765'))
            except ValueError:
                base_port = 8765
        vault = Path(tempfile.gettempdir()) / 'leakedwiki-public-scan'
        vault.mkdir(parents=True, exist_ok=True)
        attempts = 1
    else:
        bind_host = args.host or '127.0.0.1'
        base_port = args.port if args.port is not None else 8765
        vault = Path(args.vault).expanduser().resolve()
        vault.mkdir(parents=True, exist_ok=True)
        attempts = 12

    server = None
    port = base_port
    for candidate in range(base_port, base_port + attempts):
        try:
            server = LeakedWikiServer((bind_host, candidate), partial(LeakedWikiHandler, directory=str(APP_DIR)), vault, APP_DIR)
            port = candidate
            break
        except OSError:
            continue
    if server is None:
        print(f'Could not bind {bind_host}:{base_port}.', file=sys.stderr)
        return 1

    if PUBLIC_SCAN:
        print('  LEAKEDWIKI.SITE - public scan API (stateless)')
        print('  ------------------------------------------------------')
        print(f'  Listen   : {bind_host}:{port}')
        print('  Endpoints: /api/status · /api/scan/username · /api/scan/phone')
        print(f'  Origins  : {", ".join(sorted(PUBLIC_ORIGINS))}')
        print(f'  Limits   : {PUBLIC_RATE_MAX} scan requests / {PUBLIC_RATE_WINDOW}s per IP · cache {SCAN_CACHE_TTL}s')
        print('  Vault    : disabled (static site stores notes in browser localStorage)')
        print('  Stop     : Ctrl+C')
        print()
    else:
        url = f'http://127.0.0.1:{port}/'
        print('  LEAKEDWIKI.SITE - local OSINT notebook + handle scanner')
        print('  ------------------------------------------------------')
        print(f'  App      : {url}')
        print(f'  Vault    : {vault}')
        print(f'  Notes    : {len(list_markdown(vault))}')
        print(f'  Scanner  : {len(PLATFORMS)} platforms ({", ".join(PLATFORMS.keys())}) + phone intel')
        print('  Stop     : Ctrl+C')
        print()
        if not args.no_open:
            threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
