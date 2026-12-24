# LeakedWiki.site

**The dark, local-first OSINT notebook + live nickname & phone scanner.**  
Trace a handle across 15 public platforms, run a mobile number through
offline carrier/region intelligence and a public-web mention lookup, save
every hit as linked Markdown notes, then explore the network as a
force-directed graph and an offline world map. Black/red terminal theme. No
accounts, no telemetry, no third-party APIs.

![Scanner](docs/screenshot-scan.png)

| Editor | Graph | Map |
| --- | --- | --- |
| ![Editor](docs/screenshot-editor.png) | ![Graph](docs/screenshot-graph.png) | ![Map](docs/screenshot-map.png) |

---

## Quick start

### Windows (easiest)

1. Open the `osint-atlas` folder.
2. Double-click **`start.bat`** (needs Python 3.9+ — check with `python --version`).
3. Your browser opens **http://127.0.0.1:8765/**.
4. The vault starts empty. Hit **🎯 Scan nickname** to probe a handle, or **Load
   demo case** to explore a fictional sample investigation.

### Any OS

```bash
cd osint-atlas
python server.py            # opens http://127.0.0.1:8765/ automatically
python server.py --no-open  # do not launch a browser
python server.py --port 9000 --vault "D:\cases\my-vault"
```

The server uses **only the Python standard library** (no `pip install`, no
Node.js) and binds to `127.0.0.1` only. The startup banner lists the vault path,
port and scanner platforms.

### Without the server

Open `index.html` directly in Edge/Chrome/Firefox. The notebook, graph, map,
Markdown vault, indicator extraction and name → handle generator still work in
**Browser vault** mode (`localStorage`). The **live nickname scanner needs the
local server** — in browser-vault mode the Scan view explains this and disables
probing.

### Publish on GitHub Pages + your domain

The folder is ready for a free static site on GitHub Pages: `.gitignore`
excludes the private `vault/`, `CNAME` holds `leakedwiki.site` (edit it if your
domain differs), `.nojekyll` disables Jekyll processing. Step-by-step
instructions (repo, upload, Pages settings, DNS records, HTTPS and what works
online vs. only locally) are in **[DEPLOY.md](DEPLOY.md)**.

> GitHub Pages cannot run `server.py`: online, the app runs in browser-vault
> mode (notes in `localStorage`, pivots and name → handles work; live handle and
> phone scanning still require `start.bat` on your PC). To make the live
> scanners work online too, host the stateless scan API
> (`python server.py --public-scan`) and set `apiBase` in `js/config.js` —
> see [DEPLOY.md](DEPLOY.md).

---

## The Nickname Scanner

![Name → handles](docs/screenshot-scan-name.png)

The **Scan** tab (`Alt+4`) has three tools: **Nickname scan**, **Name → handles** and **Phone scan**.

### 1. Nickname scan

Type a handle (`@` is optional; letters, digits, dot, dash, underscore — max 40
characters), pick platforms with the toggle chips (all 15 armed by default) and
press **⌁ Scan**.

* The browser queues the selected platforms and probes them through your local
  server with **5 parallel requests**; cards update live from `PROBING` to
  `FOUND` / `NOT FOUND` / `UNKNOWN` / `INVALID`.
* The **LIVE FEED** panel streams timestamped results (`GH → FOUND · HTTP 200 ·
  326ms`), a progress bar and counters track the run, and **■ Stop** cancels a
  scan in flight.
* Click any found or unknown card to open the public profile in a new tab.
* **＋ Save N found to vault** turns the result into linked notes (see below).
* **⧉ Copy links** copies all found URLs to the clipboard.

| Platform | Code | Public profile checked | Detection method |
| --- | --- | --- | --- |
| GitHub | GH | `github.com/{u}` | HTTP 200 vs 404 |
| GitLab | GL | `gitlab.com/{u}` | public API `gitlab.com/api/v4/users?username={u}` |
| X / Twitter | X | `x.com/{u}` | `publish.twitter.com/oembed` (200 vs 404) |
| YouTube | YT | `youtube.com/@{u}` | HTTP 200 vs 404 |
| TikTok | TT | `tiktok.com/@{u}` | `tiktok.com/oembed` (200 vs 400) |
| Twitch | TW | `twitch.tv/{u}` | page title marker (`Name - Twitch`) |
| Telegram | TG | `t.me/{u}` | page marker `tgme_page_title` |
| Bluesky | BS | `bsky.app/profile/{u}.bsky.social` | public AT Protocol `getProfile` API |
| Mastodon | MA | `mastodon.social/@{u}` | HTTP 200 vs 404 |
| Keybase | KB | `keybase.io/{u}` | HTTP 200 vs 404 |
| Steam | ST | `steamcommunity.com/id/{u}` | page title marker (`Steam Community :: Error` = missing) |
| Hacker News | HN | `news.ycombinator.com/user?id={u}` | page title/marker |
| DEV Community | DV | `dev.to/{u}` | HTTP 200 vs 404 |
| SoundCloud | SC | `soundcloud.com/{u}` | HTTP 200 vs 404 |
| about.me | AM | `about.me/{u}` | HTTP 200 vs 404 |

**Status meanings**

| Badge | Meaning |
| --- | --- |
| `FOUND` | Profile page or public API confirmed the account (green card). |
| `NOT FOUND` | The platform explicitly reported no such profile. |
| `UNKNOWN` | Blocked (403/429), anti-bot challenge, timeout, network error, or an ambiguous page. Open manually. |
| `INVALID` | The handle syntax does not exist on that platform — e.g. dots or underscores on GitHub, >15 chars on X, <4 chars on Twitch. Rows still show the platform's URL layout. |

**Rules per platform** are enforced from a fixed allow-list in `server.py`
(for example GitHub: letters/digits/hyphen, max 39; X: 1–15 letters/digits/
underscore; Telegram: 5–32 letters/digits/underscore). Handles that fail a
platform's rule are reported `INVALID` without sending a request.

**Saving to the vault** (found profiles only):

* a handle note (title = handle, `type: username`, tags `scan`, attributes
  `platforms`, `found`, `lastScan`, `source`) listing every found profile as a
  wiki link; if the note already exists the scan is appended as a new dated
  section,
* one `url` note per found profile (title = profile URL, `type: url`, tags
  `scan`, attributes `platform`, `status`, `source`) whose body links back to
  the handle note.

Everything lands in the graph as connected entities, in backlinks, and in the
inspector — ready for pivots, notes and reports.

**Caching**: results are cached in server memory for 5 minutes per
platform + handle (cards show `cached` in the meta line). Re-scanning the same
handle inside that window is instant.

**Honest limits**

* Reddit, Instagram, Facebook, LinkedIn and Pinterest block unauthenticated
  automated requests or return login walls / identical pages for every handle.
  They are intentionally **not** in the scanner; they remain in the inspector's
  pivot list for manual checking. This is why the field-notes panel and the
  `UNKNOWN` badge exist instead of fake confidence.
* A found profile might belong to someone else with the same nickname — verify
  manually before asserting identity.
* The scanner is a public-page probe, not a breach downloader, login bypass or
  private-data lookup. Respect local law and each platform's terms; heavy
  scanning can get your IP rate-limited by a platform (shown as `UNKNOWN`).

### 2. Name → handles

Enter a full name, a nickname or a username (`Jonas Keller`, `jkeller88`, …)
and press **Generate handles**.

* **Search pivots** — one-click web and people-search links: Google, Bing,
  DuckDuckGo, Google News, Wikipedia, plus LinkedIn / X / Facebook people search
  and TruePeopleSearch (US) for multi-part names; WhatsMyName, GitHub users and
  plain Google for nicknames.
* **Candidate handles** — generated permutations (lower-cased, diacritics
  stripped, limited to valid handle characters):
  * two or more name parts: `firstlast`, `first.last`, `first_last`, `first-last`,
    `flast`, `f.last`, `f_last`, `firstl`, `first.l`, `first_l`, `lastfirst`,
    `last.first`, `last_first`, `last-first`, `firstmiddlelast`, dotted variants,
    first and last name alone;
  * single nickname: `nick`, `nick1`, `nick7`, `nick88`, `nick99`, `nick2024`,
    `nick2025`, `nick2026`, `realnick`, `thenick`, `nick_official`,
    `nickofficial`, `nick_hq`, `nick.official`.
* Every candidate has **COPY** and **SCAN →** buttons. `SCAN →` switches back to
  the Nickname scan tab, fills the handle and starts the probe immediately.

### 3. Phone scan

Enter a mobile or landline number (`+49 176 46172196`, `0176 46172196`,
`+1 202 555 0147`, …), pick the default country for national-format input and
press **⌁ Scan number**.

* **Offline number intelligence** (no network — embedded metadata):
  * E.164 normalization, country + ISO + calling code, national and
    international formatting.
  * Validation of the national-number length (e.g. German mobile numbers need
    10–11 digits after `+49`). Invalid numbers still show what was parsed and
    why they failed.
  * **Line type** — Mobile, Fixed line, Fixed or mobile, Toll-free, Premium
    rate, VoIP / non-geographic, Special / service number.
  * **Carrier** — German mobile prefixes (`0151`, `0160`, `0170`, `0171`, `0175`
    Telekom; `0152`, `0162`, `0172`–`0174` Vodafone; `0176`/`0177` Telefónica o2
    / former E-Plus; `0155`/`0156`/`0157` 1&1 / o2). Always shown as an
    **offline prefix estimate**, never as a live HLR lookup.
  * **Region / city** — German area codes (`0221` → Köln, `030` → Berlin, …)
    plus area-code tables for the UK, Austria, Switzerland, Italy, the
    Netherlands, Türkiye, France, Spain, Australia and NANP (US/Canada).
* **Public web mentions** — the local server queries Bing's public RSS results
  feed for the quoted international, national and E.164 forms of the number and
  keeps only results whose title/snippet/URL actually contains the number.
  Outcomes mirror the handle scanner: `FOUND` (clickable snippets),
  `NOT FOUND`, `UNKNOWN` (blocked / network error), `INVALID`. Snippets are
  unverified public text — a hit is a lead, not proof of identity.
* **Signal cards** — `FMT` number format, `LIN` line type, `CAR` carrier prefix,
  `REG` region and `WEB` web mentions; the LIVE FEED streams each result.
* **Lookup pivots** — Truecaller, Sync.me, WhatsApp, Telegram, Epieos, Das
  Telefonbuch, DasÖrtliche plus Google / Bing / DuckDuckGo searches for the
  international, national and E.164 forms.
* **Scan options** — toggle **Web mentions (Bing)** on/off (`web=0` skips the
  network lookup) and use **＋ Paste info block** to drop in raw text like:

  ```text
  [[mert]]
  phone number +49 176 46172196
  [[mert]]
  +49 176 46172196
  [[mert]]
  nickname bechtel
  [[mert]]
  city Germany
  [[mert]]
  cologne
  ```

  The parser reads every phone number, `nickname`, `city`, `country`, labelled
  `name` and the `[[wiki-tag]]` marker, pre-fills the phone input and the save
  fields (name = `mert`, nickname = `bechtel`, city = `Cologne`, country =
  `Germany`), and lists each number with its own **SCAN →** button. Tick
  **Scan every number found** to probe all numbers in the block one after
  another.
* **＋ Save phone to vault** — creates (or updates) a `phone` note titled with
  the E.164 number. Optional fields **Nickname**, **City**, **Name / owner
  label** and **Tags** become attributes (`nickname`, `city`, `owner`) and tags
  alongside `e164`, `country`, `iso`, `callingCode`, `lineType`, `carrier`,
  `region`, `lastScan` and `source`. The body records the scan summary and
  every web mention as Markdown links; re-scanning the same number appends a
  dated section.
* **🔒 Lock note with password** — tick the lock option and enter a password
  (min 4 chars, repeated) before saving. The note body and all attributes
  (nickname, city, owner, number, evidence …) are encrypted with
  **AES-256-GCM**, the key derived from the password with **PBKDF2-SHA256**
  (210 000 iterations, random salt + IV). Only the title, type and tags stay
  readable in the vault. Re-saving the same number while the note is locked
  requires the same password and appends a new section; saving without the
  lock is refused so an encrypted note is never silently downgraded to
  plaintext.
* **⧉ Copy links** copies all pivot and mention URLs.
* Web-mention results are cached in server memory for 5 minutes per E.164
  number.

### 4. Password-locked notes

Any note can be protected with a password — in the phone save box (**🔒 Lock
note with password**) or from the editor toolbar of a normal note (**🔒 Lock**).

* The body and the whole attribute map are serialized and encrypted with
  **AES-256-GCM**; the 256-bit key is derived from your password with
  **PBKDF2-SHA256** (210 000 iterations, 16-byte random salt, 12-byte random
  IV). The ciphertext is stored in the Markdown body as a fenced
  `lw-locked` envelope and the front matter keeps only `attr.locked:
  aes-256-gcm` plus an optional plain-text `attr.lockHint`.
* Opening a locked note shows a lock screen (AES-GCM / PBKDF2 details, hint,
  password field). A wrong password fails cleanly with `Wrong password`.
* After unlocking, the decrypted content is shown **read-only in memory
  only**: decrypted attributes, the rendered Markdown body and a
  **⤓ .md** download of the plaintext. **🔒 Lock again** (or reloading the
  page) discards the decrypted copy — it is never written back to disk.
  There is no password recovery; the title, type and tags stay visible in
  the vault list, so keep identifying titles in mind when choosing what to
  lock.
* Locking uses the browser's Web Crypto API, which needs a secure context —
  the local server at `http://127.0.0.1:8765/` (or `localhost`) works; opening
  `index.html` from disk may not expose `crypto.subtle`.
* Automatic lock-tagging: notes locked via the scan save box get a `locked`
  tag (alongside `scan`), and editor-locked notes also get `locked`.

---

## What else is in the box

| Area | Highlights |
| --- | --- |
| **Vault** | Plain Markdown files with YAML front matter; per-note password lock (AES-256-GCM); rename propagation; `.trash/` on delete; Obsidian-compatible |
| **Entities** | 16 types: person, email, phone, account/username, address, location, organization, domain, IP, URL, social post, wallet, event, media, document, note — each with icon, colour, suggested attributes and OSINT pivots |
| **Editor** | Markdown with live preview, `[[Wiki Links]]`, `[[Target\|relation]]` edge labels, task lists, quotes, code, images; tags, aliases, key/value attributes, coordinates; inline **Extract indicators** |
| **Inspector** | Normalized facts (E.164 phone, Gravatar MD5, coordinates), curated external pivots per type (HIBP, Gravatar, RDAP, crt.sh, Shodan, VirusTotal, AbuseIPDB, Censys, profile checks, WhatsApp, Truecaller, maps, Wayback, explorers …), alias searches, source links, outgoing links and backlinks with context |
| **Indicator extraction** | Finds emails, phone numbers, IPv4, URLs, domains and BTC/ETH wallets in note text or pasted raw text; creates new typed notes or links existing ones (phone numbers matched by digits, emails case-insensitively) and appends an `## Extracted indicators` section |
| **Graph** | Force-directed canvas graph: drag, zoom, pan, highlight search, type legend filters, relayout, fit, dashed unresolved-link nodes, click-to-open, PNG export |
| **Map** | Fully offline world map (Natural Earth 1:110m bundled — no tiles, no internet): pins, popups, list + fly-to, country hover, double-click to create a location note, “Pin at center”, OSM search button |
| **Dashboard** | Stats, recent notes, vault composition, case tags, roadmap, backup/import, shortcut reference |
| **Palette** | `Ctrl+K` / `Ctrl+O` — quick open notes + commands (scanner, new entity by type, views, export/import, demo, PNG, help) |
| **Backup** | JSON export / merge import; deleted disk files go to `vault/.trash/` |
| **Demo** | Fictional `case/demo` with persons, infrastructure, an event and two geo pins — restyled for the dark theme |

Dashboard and entity inspector:

| Dashboard & roadmap | Entity note + inspector |
| --- | --- |
| ![Dashboard](docs/screenshot-dashboard.png) | ![Entity](docs/screenshot-entity.png) |

Offline map (world view):

![World map](docs/screenshot-map-world.png)

---

## Vault format & Obsidian compatibility

Every note is one UTF-8 Markdown file in `vault/` (or the `--vault` folder):

```markdown
---
id: n_58e50f6be5d1
title: Jonas Keller
type: person
tags: ["case/demo"]
aliases: ["J. Keller"]
lat: 52.52
lng: 13.405
attr.role: Logistics coordinator (claimed)
attr.source: Case Demo — Brief
created: "2026-12-24T14:15:30.000Z"
updated: "2026-12-24T14:15:32.000Z"
---

Primary subject in [[Case Demo — Brief]]. Uses [[+1 202 555 0147|phone]].
```

* File names derive from the title; characters illegal on Windows
  (`<>:"/\|?*`) are replaced, reserved device names (`con`, `nul`, …) are
  prefixed with `_`, collisions get ` (2)`.
* The same folder opens as an Obsidian vault: YAML front matter, `[[wiki links]]`,
  `[[Target|alias]]`, tags and Markdown render normally. LeakedWiki-specific
  fields are `type`, `lat`, `lng` and `attr.*`; relation labels appear as
  display aliases in Obsidian.
* Scan results written to disk follow the same rules:
  * handle note → `{handle}.md` with `type: username`, tags `["scan"]`, attributes
    `attr.platforms`, `attr.found`, `attr.lastScan`, `attr.source`;
  * profile notes → one `.md` per found URL titled with the full URL
    (`https://…` becomes `https ___ ….md` on disk) with `type: url`, tags
    `["scan"]`, attributes `platform` / `status` / `source`.
* Unknown front-matter keys and non-`.md` files are left untouched.
* **Export backup** downloads `leakedwiki-backup-YYYYMMDD.json`:

```json
{ "app": "leakedwiki", "site": "leakedwiki.site", "version": 1,
  "files": [ { "name": "Note.md", "content": "---\n…" } ] }
```

**Import backup** merges files: notes whose title already exists are skipped;
new notes get a fresh id and safe unique file name.

---

## Storage modes

| | Disk vault | Browser vault |
| --- | --- | --- |
| When | You started `server.py` / `start.bat` | You opened `index.html` directly, or the server is unreachable |
| Where | Markdown files in `vault/` | `localStorage["leakedwiki:vault:v1"]` (old `osint-atlas:vault:v1` key is read as fallback) |
| Pill in top bar | green **● Disk vault** | amber **● Browser vault** |
| Nickname scanner | ✅ live via local server | ❌ offline (notice shown) |
| Best for | real work, backups, Obsidian, scanner | a quick spin / locked-down machine |

The pill is clickable and explains the current mode. The disk vault is the
recommended way to work.

---

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` or `Ctrl+O` | Command palette / quick open (notes + commands) |
| `Ctrl+S` | Save the current note now |
| `Ctrl+B` | Toggle the sidebar |
| `Ctrl+I` | Toggle the inspector |
| `Alt+1…5` | Note · Graph · Map · Scan · Dashboard |
| `Tab` (in body) | Insert two spaces |
| `Enter` | Commit title/attribute fields, submit forms, run scans, pick palette items |
| `↑` `↓` | Navigate the palette / link picker |
| `Esc` | Close dialog, cancel title edit |

Gestures: **graph** — drag nodes, scroll to zoom, drag background to pan, click a
node to open, legend chips toggle types. **Map** — drag to pan, scroll to zoom,
click a marker for its popup, double-click empty map to create a location note.

---

## Privacy, security & limits

* **No telemetry, no analytics, no accounts, no outbound requests at startup.**
  External connections happen in exactly two cases: (1) you click a pivot link
  (opens a new tab with `rel="noopener noreferrer"`), (2) you press **Scan** —
  then only your local server talks to the fixed platform allow-list above, or
  (for phone scans) queries Bing's public RSS results feed.
* The map is fully offline — country outlines come from bundled
  `data/world.js` (Natural Earth 1:110m, public domain). No map tiles are loaded.
* `server.py` binds to `127.0.0.1` only; API calls require a local `Host` header;
  state-changing calls require a same-origin `Origin`; scan requests additionally
  reject cross-site `Sec-Fetch-Site`; static files are allow-listed (vault,
  dotfiles and server source are never served over HTTP); filenames are validated
  against traversal, reserved Windows names and non-`.md` extensions; deleted
  disk notes move to `.trash/`.
* The scan endpoint accepts only a platform id from the fixed list and a handle
  matching `[A-Za-z0-9._-]{1,40}` — it cannot be pointed at arbitrary URLs.
  The phone endpoint accepts only a phone-shaped string (digits, spaces and
  `+ ( ) . - /`, max 40 chars) and a default-country code from a fixed list; it
  also cannot be pointed at arbitrary URLs. Server-side outbound requests use
  an 8 s timeout and 350 KB response cap, and results are cached for 5 minutes
  to avoid hammering platforms.
* Markdown preview escapes all HTML and only links `http(s)` URLs and notes.
  Note content is never inserted as raw HTML.
* **The vault is not encrypted by default.** Notes are plain files / plain
  `localStorage`. Individual notes can be locked with a password (see
  “Password-locked notes”): body and attributes are then AES-256-GCM
  ciphertext, while title, type and tags stay readable. Protect the folder with
  OS permissions or full-disk encryption as well. Full-vault encryption is on
  the v2.0 roadmap.
* **The scanner reports public profile signals, not verified identity.** Handle
  collisions produce false positives; blocked sites produce `UNKNOWN`; platform
  layouts change and heuristics can drift. Verify findings before relying on
  them.
* **Note locks run locally with Web Crypto** — AES-256-GCM, key derived with
  PBKDF2-SHA256 (210 000 iterations, random salt). Unlocked plaintext exists
  only in page memory for the current view and is never written back or saved
  to `localStorage`. Backups and `.md` exports of a locked note contain only the
  ciphertext; exporting plaintext is an explicit action while unlocked.
* **Pivots and the scanner contact third-party sites** — those sites receive the
  indicator/handle you submit. Some pivots need login, show captchas or block
  automation. Use the tool lawfully and within platform terms; you are
  responsible for your queries.
* “555-01xx” phone numbers, `.example` domains, TEST-NET IPs and all names and
  companies in the demo case are fictional.

---

## Project layout

```
osint-atlas/
├─ index.html              app shell + Scan view
├─ start.bat               Windows launcher (finds py/python, opens browser)
├─ CNAME                   GitHub Pages custom domain (leakedwiki.site)
├─ .nojekyll               serve files as-is on GitHub Pages
├─ DEPLOY.md               GitHub Pages + domain setup guide
├─ server.py               local vault server + handle & phone scanner (stdlib only)
├─ css/app.css             black/red terminal theme + scanner styles
├─ js/
│  ├─ util.js              escaping, MD5, clipboard, download, helpers
│  ├─ config.js            optional hosted scan API origin (apiBase)
│  ├─ osint.js             entity types, phone parsing, indicator detection, pivots
│  ├─ markdown.js          safe Markdown + wiki-link renderer
│  ├─ vault.js             front matter, storage adapters (disk/local), link engine
│  ├─ lock.js              per-note password lock (AES-256-GCM + PBKDF2-SHA256, Web Crypto)
│  ├─ demo.js              fictional demo case
│  ├─ graph.js             canvas force-directed graph
│  ├─ map.js               offline canvas world map (Web Mercator)
│  ├─ editor.js            note editor, attribute/geo handling, inspector
│  ├─ scan.js              nickname scanner UI, name → handles, phone scan, save to vault
│  └─ app.js               views, modals, palette, dashboard, boot
├─ data/world.js           bundled Natural Earth country outlines
├─ tools/build_world.py    rebuild world.js from Natural Earth GeoJSON
├─ docs/                   screenshots used in this README
├─ vault/                  your Markdown notes (+ .trash/ on deletions)
├─ ROADMAP.md              shipped v1.0 / v1.1 and planned v1.2 / v1.3 / v2.0
└─ README.md
```

### Scanner API (for scripts / extensions)

```
GET /api/scan/username?platform=github&handle=torvalds
```

```json
{
  "platform": "github", "label": "GitHub", "handle": "torvalds",
  "url": "https://github.com/torvalds", "status": "found",
  "httpStatus": 200, "reason": "Profile page reachable (HTTP 200)",
  "checkedAt": "2026-12-24T15:25:58Z", "cached": false
}
```

* `platform` ∈ `github, gitlab, x, youtube, tiktok, twitch, telegram, bluesky,
  mastodon, keybase, steam, hackernews, devto, soundcloud, aboutme`.
* `status` ∈ `found, not_found, unknown, invalid`.
* Unknown platform / malformed handle → `400 {"error": …}`; wrong `Host`,
  cross-site `Sec-Fetch-Site` or foreign `Origin` → `403`; unknown `/api/*` →
  `404`.

```
GET /api/scan/phone?number=%2B49%20176%2000000000&country=DE&web=1
```

```json
{
  "input": "+49 176 00000000", "e164": "+4917600000000", "valid": true,
  "countryCode": "49", "iso": "DE", "country": "Germany",
  "national": "0176 00000000", "international": "+49 176 00000000",
  "lineType": "mobile", "lineLabel": "Mobile",
  "carrier": "Telefónica (o2, former E-Plus)",
  "carrierBasis": "mobile prefix 0176 (offline estimate)",
  "region": "", "regionBasis": "", "ndc": "176", "subscriber": "00000000",
  "nsn": "17600000000", "nsnLength": 11, "cached": false,
  "pivots": [ { "group": "Phone lookups", "links": [ { "label": "Truecaller", "url": "…" } ] } ],
  "web": { "status": "not_found", "mentions": [], "reason": "No public web page mentioning this number in Bing results", "checkedAt": "…" },
  "checkedAt": "…"
}
```

* `number` — 4–40 chars of digits, spaces and `+ ( ) . - /`; national formats
  use `country` (ISO-2 from the fixed country list, default `DE`); `+…` / `00…`
  input ignores it.
* `web=0` skips the Bing web-mention lookup (`web.status` = `unknown`).
* `web.status` ∈ `found, not_found, unknown, invalid`; `web.mentions[]` items
  carry `title`, `url`, `snippet`, `source` and only contain pages whose
  title/snippet/URL actually includes the number.
* Invalid number characters → `400 {"error": …}`; unknown/malformed numbers
  return `200` with `"valid": false` and a `reason`.

### Hosting the scanner online (`--public-scan`)

```
python server.py --public-scan                 # binds 0.0.0.0:$PORT
python server.py --public-scan --port 8080 --allow-origin https://leakedwiki.site
```

* Stateless **scan-only API**: `/api/status` (mode `scan-api`),
  `/api/scan/username`, `/api/scan/phone`. Vault endpoints (`/api/notes`,
  `/api/rename`, POST/DELETE) and static files are disabled (`404`).
* CORS: only allowed `Origin`s get `Access-Control-Allow-Origin`; requests with
  a foreign `Origin` are rejected (`403`). Allowed origins default to
  `https://leakedwiki.site` and `https://www.leakedwiki.site`; override with
  repeated `--allow-origin ORIGIN` flags or the comma-separated
  `LEAKEDWIKI_ALLOWED_ORIGINS` env var.
* Rate limit: `120` scan requests per `300 s` per client IP (`429` when
  exceeded; uses `X-Forwarded-For` behind proxies).
* Port defaults to `$PORT` (for Render/Railway/Fly); `Procfile` contains
  `web: python server.py --public-scan`.
* Set `apiBase` in `js/config.js` to the API origin to let the static site use
  it; notes remain in browser `localStorage`.

---

## Troubleshooting

* **Port already in use** — `server.py` tries the next 11 ports automatically and
  prints the URL it actually bound; force one with `--port`.
* **Use another folder** — `python server.py --vault "D:\cases\project-x"`.
* **“Browser vault” when I expected files** — you opened `index.html` directly or
  the server stopped. Start `start.bat` / `python server.py` and open
  `http://127.0.0.1:8765/`. Browser vault and disk vault are separate stores:
  export from one and import into the other.
* **Scanner says it needs the local server** — you are in Browser vault mode,
  where the browser cannot make the required cross-origin probes. Use the disk
  server. (Name → handles and search pivots still work offline.)
* **Every platform shows UNKNOWN** — no internet connection, DNS/firewall blocking
  the platforms, or the local server cannot reach the internet. Hover a card (or
  read the meta line) for the reason; network errors are logged in the live feed.
* **A platform shows UNKNOWN for every handle** — the site is rate-limiting your
  IP or changed its page layout; open the profile link manually. Results are
  cached for 5 minutes, so wait before retrying.
* **A note link is red/dashed** — no note with that title (or alias) exists yet;
  click it (or the dashed node in the graph) to create it.
* **Save indicator shows “Not saved”** — vault folder is read-only/disk full, or
  `server.py` stopped; the tooltip shows the error and pending edits are retried
  on the next change.
* **Python not found on Windows** — install Python 3 from python.org and tick
  “Add python.exe to PATH”, or run `py server.py`.
* **Rebuild the map data** —
  `python tools/build_world.py path\to\ne_110m_admin_0_countries.geojson`.

---

## Roadmap & credits

Shipped: **v1.0 Atlas Core** and **v1.1 Dark Scan**. Next: **v1.2 Fieldwork**
(timeline, case workspace, batch scans, scan history, importers, reports,
revisions), **v1.3 Connected** (identity merge, evidence hashing, explicit lookup
connectors, matrix/geotime) and **v2.0 Atlas** (encrypted vaults, plugins,
desktop wrapper, on-device extraction). Full detail in [ROADMAP.md](ROADMAP.md)
or the Dashboard card.

* Country outlines: [Natural Earth](https://www.naturalearthdata.com/) 1:110m
  Admin 0 countries (public domain), via `nvkelso/natural-earth-vector`.
* Everything else: vanilla HTML/CSS/JavaScript and the Python standard library.

LeakedWiki.site is a local OSINT notebook for **public** data. You are
responsible for using it lawfully and respecting the terms of the sites you
query.
