/* LeakedWiki.site — entity types, indicator detection and pivot URLs */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const enc = encodeURIComponent;

  const TYPES = {
    person:       { label: 'Person',       icon: '👤', color: '#ff3b5c', attrs: ['role', 'nationality', 'born', 'occupation', 'associates', 'source'] },
    email:        { label: 'Email',        icon: '📧', color: '#ff7043', attrs: ['provider', 'status', 'breaches', 'firstSeen', 'source'] },
    phone:        { label: 'Phone',        icon: '📱', color: '#ff9f43', attrs: ['country', 'carrier', 'lineType', 'status', 'source'] },
    username:     { label: 'Account',      icon: '🏷️', color: '#ffc93c', attrs: ['platform', 'url', 'displayName', 'firstSeen', 'source'] },
    address:      { label: 'Address',      icon: '🏠', color: '#ff5d8f', attrs: ['street', 'city', 'region', 'postal', 'country', 'source'] },
    location:     { label: 'Location',     icon: '📍', color: '#ff1744', attrs: ['category', 'city', 'country', 'source'] },
    organization: { label: 'Organization', icon: '🏢', color: '#e0457b', attrs: ['industry', 'registration', 'country', 'website', 'source'] },
    domain:       { label: 'Domain',       icon: '🌐', color: '#ff7f50', attrs: ['registrar', 'created', 'nameservers', 'ip', 'source'] },
    ip:           { label: 'IP Address',   icon: '🖥️', color: '#ff5722', attrs: ['asn', 'org', 'country', 'city', 'reverseDns', 'source'] },
    url:          { label: 'URL',          icon: '🔗', color: '#ff8a80', attrs: ['status', 'title', 'firstSeen', 'source'] },
    social:       { label: 'Social Post',  icon: '💬', color: '#ff4fa3', attrs: ['platform', 'url', 'author', 'date', 'source'] },
    wallet:       { label: 'Wallet',       icon: '🪙', color: '#ffd166', attrs: ['network', 'balance', 'firstTx', 'source'] },
    event:        { label: 'Event',        icon: '🗓️', color: '#d7263d', attrs: ['date', 'status', 'participants', 'source'] },
    image:        { label: 'Media',        icon: '🖼️', color: '#ff6f91', attrs: ['url', 'platform', 'date', 'source'] },
    document:     { label: 'Document',     icon: '📄', color: '#e0a458', attrs: ['url', 'author', 'date', 'source'] },
    note:         { label: 'Note',         icon: '🗒️', color: '#e8d5d8', attrs: ['source', 'status'] }
  };

  const GEO_TYPES = new Set(['location', 'address', 'event']);

  function typeMeta(type) { return TYPES[type] || TYPES.note; }

  function typeOptionsHtml(selected) {
    return Object.keys(TYPES).map((key) => {
      const t = TYPES[key];
      return `<option value="${key}"${key === selected ? ' selected' : ''}>${t.icon} ${A.util.esc(t.label)}</option>`;
    }).join('');
  }

  /* ---------- phone helpers ---------- */
  const CALLING_CODES = {
    '1': 'United States / Canada (+1)', '7': 'Russia / Kazakhstan (+7)', '20': 'Egypt', '27': 'South Africa',
    '30': 'Greece', '31': 'Netherlands', '32': 'Belgium', '33': 'France', '34': 'Spain', '39': 'Italy',
    '40': 'Romania', '41': 'Switzerland', '43': 'Austria', '44': 'United Kingdom', '45': 'Denmark',
    '46': 'Sweden', '47': 'Norway', '48': 'Poland', '49': 'Germany', '51': 'Peru', '52': 'Mexico',
    '54': 'Argentina', '55': 'Brazil', '56': 'Chile', '57': 'Colombia', '60': 'Malaysia', '61': 'Australia',
    '62': 'Indonesia', '63': 'Philippines', '64': 'New Zealand', '65': 'Singapore', '66': 'Thailand',
    '81': 'Japan', '82': 'South Korea', '84': 'Vietnam', '86': 'China', '90': 'Türkiye', '91': 'India',
    '92': 'Pakistan', '94': 'Sri Lanka', '98': 'Iran', '212': 'Morocco', '234': 'Nigeria', '254': 'Kenya',
    '351': 'Portugal', '353': 'Ireland', '358': 'Finland', '380': 'Ukraine', '420': 'Czechia',
    '966': 'Saudi Arabia', '971': 'United Arab Emirates', '972': 'Israel'
  };
  const CC_ISO = {
    '1': 'us', '7': 'ru', '20': 'eg', '27': 'za', '30': 'gr', '31': 'nl', '32': 'be', '33': 'fr', '34': 'es', '39': 'it',
    '40': 'ro', '41': 'ch', '43': 'at', '44': 'uk', '45': 'dk', '46': 'se', '47': 'no', '48': 'pl', '49': 'de', '51': 'pe',
    '52': 'mx', '54': 'ar', '55': 'br', '56': 'cl', '57': 'co', '60': 'my', '61': 'au', '62': 'id', '63': 'ph', '64': 'nz',
    '65': 'sg', '66': 'th', '81': 'jp', '82': 'kr', '84': 'vn', '86': 'cn', '90': 'tr', '91': 'in', '92': 'pk', '94': 'lk',
    '98': 'ir', '212': 'ma', '234': 'ng', '254': 'ke', '351': 'pt', '353': 'ie', '358': 'fi', '380': 'ua', '420': 'cz',
    '966': 'sa', '971': 'ae', '972': 'il'
  };

  function normalizePhone(raw) {
    const s = String(raw || '').trim();
    let plus = s.startsWith('+') || /^00\d/.test(s.replace(/[\s().-]/g, ''));
    let digits = s.replace(/\D/g, '');
    if (digits.startsWith('00') && !s.startsWith('+')) digits = digits.slice(2);
    let assumed = false;
    if (!plus) {
      if (digits.length === 10) { digits = '1' + digits; assumed = true; }
      else if (digits.length === 11 && digits.startsWith('1')) { assumed = true; }
    }
    let cc = '';
    let country = '';
    for (const len of [3, 2, 1]) {
      const prefix = digits.slice(0, len);
      if (CALLING_CODES[prefix]) { cc = prefix; country = CALLING_CODES[prefix]; break; }
    }
    return {
      digits,
      cc,
      iso: cc ? (CC_ISO[cc] || 'us') : '',
      country,
      assumed,
      e164: digits ? '+' + digits : ''
    };
  }

  /* ---------- indicator detection ---------- */
  const FILE_TLDS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'pdf', 'js', 'mjs', 'css', 'json', 'xml', 'txt', 'html', 'htm', 'zip', 'gz', 'exe', 'dll', 'mp3', 'mp4', 'mov', 'csv', 'md', 'log', 'py']);

  function detectIndicators(text) {
    const src = String(text || '').replace(/\u0000/g, '');
    const taken = [];
    const found = [];
    const overlaps = (a, b) => taken.some(([x, y]) => a < y && b > x);
    const add = (type, value, start, end) => {
      value = String(value).trim();
      if (!value) return;
      found.push({ type, value, index: start });
      taken.push([start, end]);
    };

    // URLs
    const urlRe = /\bhttps?:\/\/[^\s<>"'`]+/gi;
    let m;
    while ((m = urlRe.exec(src))) {
      let value = m[0].replace(/[.,;:!?\]\)}]+$/, '');
      if (!value || overlaps(m.index, m.index + value.length)) continue;
      let host = '';
      try { host = new URL(value).hostname; } catch (e) { host = ''; }
      if (/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(host)) {
        add('ip', host, m.index, m.index + value.length);
      } else {
        add('url', value, m.index, m.index + value.length);
      }
    }

    // Emails
    const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    while ((m = emailRe.exec(src))) {
      let value = m[0].replace(/\.+$/, '');
      const tld = value.split('.').pop().toLowerCase();
      if (FILE_TLDS.has(tld)) continue;
      if (overlaps(m.index, m.index + value.length)) continue;
      add('email', value, m.index, m.index + value.length);
    }

    // IPv4
    const ipRe = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g;
    while ((m = ipRe.exec(src))) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      add('ip', m[0], m.index, m.index + m[0].length);
    }

    // Crypto wallets
    const walletRe = /\b(?:bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|0x[a-fA-F0-9]{40})\b/g;
    while ((m = walletRe.exec(src))) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      add('wallet', m[0], m.index, m.index + m[0].length);
    }

    // International phone numbers
    const intlPhoneRe = /(^|[^\w+])(\+\d[\d\s().-]{6,18}\d)/g;
    while ((m = intlPhoneRe.exec(src))) {
      const value = m[2].replace(/\s+/g, ' ').trim();
      const start = m.index + m[1].length;
      const digitCount = value.replace(/\D/g, '').length;
      if (digitCount < 8 || digitCount > 15) continue;
      if (overlaps(start, start + value.length)) continue;
      add('phone', value, start, start + value.length);
    }

    // NANP-style numbers (e.g. 202-555-0147)
    const nanpRe = /(^|[^\d\w])((?:\(\d{3}\)|\d{3})[-. ]\d{3}[-. ]\d{4})(?!\d)/g;
    while ((m = nanpRe.exec(src))) {
      const value = m[2];
      const start = m.index + m[1].length;
      if (overlaps(start, start + value.length)) continue;
      add('phone', value, start, start + value.length);
    }

    // Domains
    const domainRe = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|edu|gov|mil|int|io|co|ai|app|dev|me|info|biz|tv|xyz|online|site|shop|store|cloud|tech|pro|link|live|news|blog|de|at|ch|uk|fr|nl|be|it|es|pt|se|no|dk|fi|pl|cz|ru|ua|tr|eu|us|ca|mx|br|ar|cl|in|pk|bd|cn|jp|kr|sg|my|id|ph|th|vn|au|nz|za|eg|ng|ke|il|ae|sa|ir|example|test|invalid|localhost)\b/gi;
    while ((m = domainRe.exec(src))) {
      const value = m[0].toLowerCase();
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(start, end)) continue;
      const tld = value.split('.').pop();
      if (FILE_TLDS.has(tld)) continue;
      if (value.split('.').length < 2) continue;
      // skip if glued to an @ or a word character (part of something else)
      if (start > 0 && /[A-Za-z0-9_@]/.test(src[start - 1])) continue;
      add('domain', value, start, end);
    }

    // Deduplicate by type + normalized value, keep first occurrence order
    const seen = new Set();
    const out = [];
    found.sort((a, b) => a.index - b.index);
    for (const item of found) {
      const key = item.type + '|' + item.value.toLowerCase().replace(/[\s().-]/g, '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  function guessType(value) {
    const s = String(value || '').trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'email';
    if (/^https?:\/\//i.test(s)) return 'url';
    if (/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(s)) return 'ip';
    if (/^\+?[\d\s().-]{7,20}$/.test(s) && s.replace(/\D/g, '').length >= 7) return 'phone';
    if (/^(?:bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|0x[a-fA-F0-9]{40})$/.test(s)) return 'wallet';
    if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(s)) return 'domain';
    return 'note';
  }

  function sanitizeAttrKey(key) {
    return String(key || '').trim().replace(/[^A-Za-z0-9 _.-]/g, '_').replace(/\s+/g, ' ').slice(0, 48).trim();
  }

  /* ---------- pivots (external lookup links; opened only on click) ---------- */
  function extUrl(u) {
    u = String(u || '').trim();
    return /^https?:\/\/\S+$/i.test(u) ? u : '';
  }

  function firstUrl(text) {
    const m = String(text || '').match(/https?:\/\/[^\s,;]+/);
    return m ? m[0].replace(/[.)\]]+$/, '') : '';
  }

  function pivotsFor(note) {
    const raw = String(note.title || '').trim();
    const q = enc(raw);
    const quote = enc('"' + raw + '"');
    const groups = [];
    const seenUrls = new Set();
    const group = (name, links) => {
      const clean = [];
      for (const link of links || []) {
        if (!link || !/^https?:\/\//i.test(link.url) || seenUrls.has(link.url)) continue;
        seenUrls.add(link.url);
        clean.push(link);
      }
      if (clean.length) groups.push({ group: name, links: clean });
    };
    const web = (name) => [
      { label: 'Google', url: 'https://www.google.com/search?q=' + quote },
      { label: 'Bing', url: 'https://www.bing.com/search?q=' + quote },
      { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' + quote }
    ];

    const type = note.type;
    const attrs = note.attrs || {};
    const lat = Number(note.lat);
    const lng = Number(note.lng);
    const hasGeo = note.lat != null && note.lng != null && isFinite(lat) && isFinite(lng);

    if (type === 'person') {
      group('Web search', [
        ...web(),
        { label: 'Google News', url: 'https://news.google.com/search?q=' + quote },
        { label: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=' + q }
      ]);
      group('People & social', [
        { label: 'LinkedIn people', url: 'https://www.linkedin.com/search/results/people/?keywords=' + q },
        { label: 'X people', url: 'https://x.com/search?q=' + q + '&f=user' },
        { label: 'Facebook people', url: 'https://www.facebook.com/search/people/?q=' + q },
        { label: 'TruePeopleSearch (US)', url: 'https://www.truepeoplesearch.com/results?name=' + q }
      ]);
    } else if (type === 'email') {
      const hash = A.util.md5(raw.toLowerCase());
      group('Identity & breaches', [
        { label: 'Have I Been Pwned', url: 'https://haveibeenpwned.com/account/' + enc(raw.toLowerCase()) },
        { label: 'Gravatar profile', url: 'https://gravatar.com/' + hash },
        { label: 'Epieos', url: 'https://epieos.com/' }
      ]);
      group('Web search', [
        ...web(),
        { label: 'GitHub users', url: 'https://github.com/search?q=' + q + '&type=users' },
        { label: 'Gravatar hash (Google)', url: 'https://www.google.com/search?q=' + enc('"' + hash + '"') }
      ]);
    } else if (type === 'phone') {
      const p = normalizePhone(raw);
      const digits = p.digits || raw.replace(/\D/g, '');
      group('Phone lookups', [
        { label: 'Truecaller', url: 'https://www.truecaller.com/search/' + (p.iso || 'us') + '/' + digits },
        { label: 'Sync.me', url: 'https://sync.me/search/?number=' + digits },
        { label: 'WhatsApp (wa.me)', url: 'https://wa.me/' + digits },
        { label: 'Epieos', url: 'https://epieos.com/' },
        { label: 'Google', url: 'https://www.google.com/search?q=' + quote },
        { label: 'Bing', url: 'https://www.bing.com/search?q=' + quote }
      ]);
      if (p.e164) group('Normalized number', [
        { label: 'E.164: ' + p.e164 + (p.country ? ' · ' + p.country : ''), url: 'https://www.google.com/search?q=' + enc(p.e164) }
      ]);
    } else if (type === 'username') {
      const u = raw.replace(/^@/, '');
      const eu = enc(u);
      group('Profile checks', [
        { label: 'GitHub', url: 'https://github.com/' + eu },
        { label: 'GitLab', url: 'https://gitlab.com/' + eu },
        { label: 'Reddit', url: 'https://www.reddit.com/user/' + eu + '/' },
        { label: 'X / Twitter', url: 'https://x.com/' + eu },
        { label: 'Instagram', url: 'https://www.instagram.com/' + eu + '/' },
        { label: 'TikTok', url: 'https://www.tiktok.com/@' + eu },
        { label: 'Telegram', url: 'https://t.me/' + eu },
        { label: 'YouTube', url: 'https://www.youtube.com/@' + eu },
        { label: 'Twitch', url: 'https://www.twitch.tv/' + eu },
        { label: 'Keybase', url: 'https://keybase.io/' + eu },
        { label: 'Pinterest', url: 'https://www.pinterest.com/' + eu + '/' },
        { label: 'Steam', url: 'https://steamcommunity.com/id/' + eu },
        { label: 'Hacker News', url: 'https://news.ycombinator.com/user?id=' + eu }
      ]);
      group('Username search', [
        { label: 'WhatsMyName', url: 'https://whatsmyname.app/?q=' + eu },
        ...web()
      ]);
    } else if (type === 'address' || type === 'location') {
      group('Maps', [
        { label: 'Google Maps', url: 'https://www.google.com/maps/search/?api=1&query=' + q },
        { label: 'OpenStreetMap', url: 'https://www.openstreetmap.org/search?query=' + q },
        { label: 'Bing Maps', url: 'https://www.bing.com/maps?q=' + q },
        { label: 'Google', url: 'https://www.google.com/search?q=' + quote }
      ]);
      if (hasGeo) {
        group('Exact coordinates', [
          { label: 'OpenStreetMap pin', url: 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=16/' + lat + '/' + lng },
          { label: 'Google Maps pin', url: 'https://www.google.com/maps?q=' + lat + ',' + lng },
          { label: 'GeoHack', url: 'https://geohack.toolforge.org/geohack.php?params=' + lat + ';' + lng }
        ]);
      }
    } else if (type === 'organization') {
      group('Company search', [
        ...web(),
        { label: 'LinkedIn companies', url: 'https://www.linkedin.com/search/results/companies/?keywords=' + q },
        { label: 'OpenCorporates', url: 'https://opencorporates.com/companies?q=' + q },
        { label: 'Google News', url: 'https://news.google.com/search?q=' + quote },
        { label: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=' + q }
      ]);
      const site = extUrl(attrs.website);
      if (site) group('Website', [
        { label: 'Open ' + site.replace(/^https?:\/\//, '').slice(0, 36), url: site },
        { label: 'Wayback Machine', url: 'https://web.archive.org/web/*/' + site }
      ]);
    } else if (type === 'domain') {
      const d = raw.toLowerCase();
      const ed = enc(d);
      group('Infrastructure', [
        { label: 'RDAP (WHOIS)', url: 'https://rdap.org/domain/' + ed },
        { label: 'Certificate transparency (crt.sh)', url: 'https://crt.sh/?q=' + enc('%25.' + d) },
        { label: 'Shodan', url: 'https://www.shodan.io/search?query=' + enc('hostname:' + d) },
        { label: 'urlscan.io', url: 'https://urlscan.io/domain/' + ed },
        { label: 'VirusTotal', url: 'https://www.virustotal.com/gui/domain/' + ed }
      ]);
      group('History & web', [
        { label: 'Wayback Machine', url: 'https://web.archive.org/web/*/' + ed },
        { label: 'WHOIS.com', url: 'https://www.whois.com/whois/' + ed },
        { label: 'Google (site:)', url: 'https://www.google.com/search?q=' + enc('site:' + d) },
        { label: 'Google exact', url: 'https://www.google.com/search?q=' + quote }
      ]);
    } else if (type === 'ip') {
      const ip = raw.trim();
      const ei = enc(ip);
      group('IP intelligence', [
        { label: 'ipinfo.io', url: 'https://ipinfo.io/' + ei },
        { label: 'Shodan', url: 'https://www.shodan.io/host/' + ei },
        { label: 'VirusTotal', url: 'https://www.virustotal.com/gui/ip-address/' + ei },
        { label: 'AbuseIPDB', url: 'https://www.abuseipdb.com/check/' + ei },
        { label: 'Censys', url: 'https://search.censys.io/hosts/' + ei },
        { label: 'RDAP', url: 'https://rdap.org/ip/' + ei },
        { label: 'BGP toolkit (Hurricane Electric)', url: 'https://bgp.he.net/ip/' + ei },
        { label: 'urlscan.io', url: 'https://urlscan.io/ip/' + ei }
      ]);
    } else if (type === 'url') {
      group('Page & archive', [
        { label: 'Open page', url: extUrl(raw) ? raw : '' },
        { label: 'Wayback Machine', url: 'https://web.archive.org/web/*/' + raw },
        { label: 'Archive.today', url: 'https://archive.ph/newest/' + raw },
        { label: 'urlscan.io search', url: 'https://urlscan.io/search/#' + enc(raw) }
      ]);
      group('Web search', [
        { label: 'Google exact', url: 'https://www.google.com/search?q=' + quote },
        { label: 'Bing exact', url: 'https://www.bing.com/search?q=' + quote }
      ]);
    } else if (type === 'social') {
      const u = extUrl(attrs.url);
      if (u) group('Post', [
        { label: 'Open post', url: u },
        { label: 'Wayback Machine', url: 'https://web.archive.org/web/*/' + u },
        { label: 'Google exact', url: 'https://www.google.com/search?q=' + quote }
      ]);
      else group('Web search', web());
    } else if (type === 'wallet') {
      const w = raw.trim();
      const ew = enc(w);
      if (/^0x[a-fA-F0-9]{40}$/.test(w)) {
        group('EVM explorer', [
          { label: 'Etherscan', url: 'https://etherscan.io/address/' + w },
          { label: 'Debank', url: 'https://debank.com/profile/' + w },
          { label: 'Blockscout', url: 'https://eth.blockscout.com/address/' + w },
          { label: 'Chainabuse', url: 'https://www.chainabuse.com/address/' + w }
        ]);
      } else {
        group('Bitcoin explorer', [
          { label: 'mempool.space', url: 'https://mempool.space/address/' + ew },
          { label: 'Blockchair', url: 'https://blockchair.com/bitcoin/address/' + ew },
          { label: 'Blockchain.com', url: 'https://www.blockchain.com/explorer/address/' + ew },
          { label: 'OXT', url: 'https://oxt.me/address/' + ew }
        ]);
      }
      group('Web search', [
        { label: 'Google exact', url: 'https://www.google.com/search?q=' + quote },
        { label: 'Chainabuse', url: 'https://www.chainabuse.com/address/' + ew }
      ]);
    } else {
      const u = extUrl(attrs.url);
      if (u && (type === 'image' || type === 'document')) {
        group('Media', [
          { label: 'Open source', url: u },
          { label: 'Wayback Machine', url: 'https://web.archive.org/web/*/' + u },
          { label: 'Google Lens', url: 'https://lens.google.com/uploadbyurl?url=' + enc(u) },
          { label: 'TinEye', url: 'https://tineye.com/search?url=' + enc(u) }
        ]);
      }
      group('Web search', [
        ...web(),
        { label: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=' + q }
      ]);
      if (type === 'event' && hasGeo) {
        group('Maps', [
          { label: 'OpenStreetMap pin', url: 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=14/' + lat + '/' + lng },
          { label: 'Google Maps pin', url: 'https://www.google.com/maps?q=' + lat + ',' + lng }
        ]);
      }
    }

    // Alias queries
    const aliases = (note.aliases || []).slice(0, 3);
    if (aliases.length) {
      const links = [];
      for (const alias of aliases) {
        const aq = enc('"' + alias + '"');
        links.push({ label: 'Google · ' + alias, url: 'https://www.google.com/search?q=' + aq });
        links.push({ label: 'DuckDuckGo · ' + alias, url: 'https://duckduckgo.com/?q=' + aq });
      }
      group('Alias searches', links);
    }

    // Source links from attributes
    const sourceLinks = [];
    ['source', 'url', 'website'].forEach((key) => {
      const u = extUrl(attrs[key]) || firstUrl(attrs[key]);
      if (!u) return;
      sourceLinks.push({ label: 'Open ' + key + ': ' + u.replace(/^https?:\/\//, '').slice(0, 38), url: u });
      sourceLinks.push({ label: 'Wayback · ' + key, url: 'https://web.archive.org/web/*/' + u });
    });
    if (sourceLinks.length) group('Sources from attributes', sourceLinks);

    return groups;
  }

  A.osint = { TYPES, GEO_TYPES, typeMeta, typeOptionsHtml, normalizePhone, detectIndicators, guessType, sanitizeAttrKey, pivotsFor };
})();
