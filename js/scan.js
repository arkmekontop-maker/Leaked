/* LeakedWiki.site — nickname / name scanner (client side; probes run through server.py) */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const U = A.util;
  const esc = U.esc;
  const q = (sel, root) => (root || document).querySelector(sel);
  const qa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // Optional hosted scan API (js/config.js -> window.LEAKEDWIKI.apiBase).
  const LW_CONFIG = window.LEAKEDWIKI || {};
  const API_BASE = String(LW_CONFIG.apiBase || '').replace(/\/+$/, '');
  const SCAN_UNAVAILABLE_MSG = 'Scanner needs the local server — run start.bat and open http://127.0.0.1:8765/ (or set apiBase in js/config.js to a hosted scan API).';
  function apiUrl(path) { return API_BASE ? API_BASE + path : path; }
  function scanAvailable() { return (v() && v().mode === 'disk') || !!API_BASE; }

  // Keep ids in sync with PLATFORMS in server.py. `code` is the monospace tag shown in the UI.
  const PLATFORMS = [
    { id: 'github',     code: 'GH', label: 'GitHub',         cat: 'Dev',      url: 'https://github.com/{u}' },
    { id: 'gitlab',     code: 'GL', label: 'GitLab',         cat: 'Dev',      url: 'https://gitlab.com/{u}' },
    { id: 'x',          code: 'X',  label: 'X / Twitter',    cat: 'Social',   url: 'https://x.com/{u}' },
    { id: 'youtube',    code: 'YT', label: 'YouTube',        cat: 'Video',    url: 'https://www.youtube.com/@{u}' },
    { id: 'tiktok',     code: 'TT', label: 'TikTok',         cat: 'Social',   url: 'https://www.tiktok.com/@{u}' },
    { id: 'twitch',     code: 'TW', label: 'Twitch',         cat: 'Social',   url: 'https://www.twitch.tv/{u}' },
    { id: 'telegram',   code: 'TG', label: 'Telegram',       cat: 'Chat',     url: 'https://t.me/{u}' },
    { id: 'bluesky',    code: 'BS', label: 'Bluesky',        cat: 'Social',   url: 'https://bsky.app/profile/{u}.bsky.social' },
    { id: 'mastodon',   code: 'MA', label: 'Mastodon',       cat: 'Social',   url: 'https://mastodon.social/@{u}' },
    { id: 'keybase',    code: 'KB', label: 'Keybase',        cat: 'Identity', url: 'https://keybase.io/{u}' },
    { id: 'steam',      code: 'ST', label: 'Steam',          cat: 'Gaming',   url: 'https://steamcommunity.com/id/{u}' },
    { id: 'hackernews', code: 'HN', label: 'Hacker News',    cat: 'Forum',    url: 'https://news.ycombinator.com/user?id={u}' },
    { id: 'devto',      code: 'DV', label: 'DEV Community',  cat: 'Dev',      url: 'https://dev.to/{u}' },
    { id: 'soundcloud', code: 'SC', label: 'SoundCloud',     cat: 'Media',    url: 'https://soundcloud.com/{u}' },
    { id: 'aboutme',    code: 'AM', label: 'about.me',       cat: 'Identity', url: 'https://about.me/{u}' }
  ];
  const BY_ID = new Map(PLATFORMS.map((p) => [p.id, p]));
  const BADGE = {
    queued: 'QUEUED', checking: 'PROBING', found: 'FOUND', not_found: 'NOT FOUND',
    unknown: 'UNKNOWN', invalid: 'INVALID'
  };
  const CLS = { queued: 'queued', checking: 'checking', found: 'found', not_found: 'notfound', unknown: 'unknown', invalid: 'invalid' };

  const Scan = {
    inited: false,
    state: {
      handle: '',
      results: {},
      activePlatforms: [],
      selected: new Set(PLATFORMS.map((p) => p.id)),
      running: false,
      scanId: 0,
      startedAt: 0,
      // phone scan state
      phoneData: null,
      phoneInput: '',
      phoneCountry: 'DE',
      phoneRunning: false,
      phoneToken: 0,
      phoneCtrl: null
    }
  };

  // Keep in sync with COUNTRY_DIAL_CODES in server.py.
  const PHONE_COUNTRIES = [
    ['DE', '🇩🇪 Germany +49'], ['AT', '🇦🇹 Austria +43'], ['CH', '🇨🇭 Switzerland +41'], ['GB', '🇬🇧 United Kingdom +44'],
    ['FR', '🇫🇷 France +33'], ['NL', '🇳🇱 Netherlands +31'], ['BE', '🇧🇪 Belgium +32'], ['LU', '🇱🇺 Luxembourg +352'],
    ['IT', '🇮🇹 Italy +39'], ['ES', '🇪🇸 Spain +34'], ['PT', '🇵🇹 Portugal +351'], ['PL', '🇵🇱 Poland +48'],
    ['CZ', '🇨🇿 Czechia +420'], ['SK', '🇸🇰 Slovakia +421'], ['HU', '🇭🇺 Hungary +36'], ['RO', '🇷🇴 Romania +40'],
    ['DK', '🇩🇰 Denmark +45'], ['SE', '🇸🇪 Sweden +46'], ['NO', '🇳🇴 Norway +47'], ['FI', '🇫🇮 Finland +358'],
    ['IE', '🇮🇪 Ireland +353'], ['TR', '🇹🇷 Türkiye +90'], ['US', '🇺🇸 United States +1'], ['CA', '🇨🇦 Canada +1'],
    ['AU', '🇦🇺 Australia +61'], ['NZ', '🇳🇿 New Zealand +64'], ['BR', '🇧🇷 Brazil +55'], ['MX', '🇲🇽 Mexico +52'],
    ['IN', '🇮🇳 India +91'], ['JP', '🇯🇵 Japan +81'], ['CN', '🇨🇳 China +86'], ['RU', '🇷🇺 Russia +7'],
    ['UA', '🇺🇦 Ukraine +380'], ['ZA', '🇿🇦 South Africa +27'], ['AE', '🇦🇪 UAE +971'], ['IL', '🇮🇱 Israel +972'],
    ['SA', '🇸🇦 Saudi Arabia +966']
  ];

  function v() { return A.Vault; }
  function toast(msg, kind) { if (A.app && A.app.toast) A.app.toast(msg, kind); }
  function profileUrl(p, handle) { return p.url.replace('{u}', handle); }
  function displayUrl(url) { return String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, ''); }

  /* ---------------- logging ---------------- */
  function log(msg, cls) {
    const el = q('#scan-log');
    if (!el) return;
    const d = new Date();
    const ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    const line = document.createElement('div');
    line.className = 'log-line' + (cls ? ' ' + cls : '');
    line.textContent = '[' + ts + '] ' + msg;
    el.appendChild(line);
    while (el.children.length > 90) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
  }

  function logResult(pid, res) {
    const p = BY_ID.get(pid);
    if (!p) return;
    const st = res.status || 'unknown';
    const cls = st === 'found' ? 'ok' : st === 'not_found' ? 'dim' : st === 'unknown' ? 'warn' : 'dim';
    let tail = st.toUpperCase().replace('_', ' ');
    const bits = [];
    if (res.httpStatus) bits.push('HTTP ' + res.httpStatus);
    if (typeof res.elapsedMs === 'number') bits.push(res.elapsedMs + 'ms');
    if (res.cached) bits.push('cached');
    if (bits.length) tail += ' · ' + bits.join(' · ');
    log(p.code.padEnd(2, ' ') + ' → ' + tail, cls);
  }

  /* ---------------- mode / chips ---------------- */
  function refreshMode() {
    const note = q('#scan-server-note');
    const noScanner = !scanAvailable();
    if (note) note.classList.toggle('hidden', !noScanner);
    updateSummary();
  }

  function renderChips() {
    const host = q('#scan-platforms');
    if (!host) return;
    host.innerHTML = PLATFORMS.map((p) => {
      const on = Scan.state.selected.has(p.id);
      return '<button type="button" class="pf-chip' + (on ? ' on' : '') + '" data-scan-platform="' + p.id + '" title="' + esc(p.cat) + ' · ' + esc(displayUrl(p.url.replace('{u}', 'you'))) + '">' +
        '<span class="pf-code">' + p.code + '</span>' + esc(p.label) + '</button>';
    }).join('');
  }

  /* ---------------- rendering ---------------- */
  function counts() {
    const c = { found: 0, not_found: 0, unknown: 0, invalid: 0, pending: 0, total: Scan.state.activePlatforms.length };
    for (const id of Scan.state.activePlatforms) {
      const r = Scan.state.results[id];
      const st = r ? r.status : 'queued';
      if (st === 'found') c.found++;
      else if (st === 'not_found') c.not_found++;
      else if (st === 'unknown') c.unknown++;
      else if (st === 'invalid') c.invalid++;
      else c.pending++;
    }
    c.done = c.total - c.pending;
    return c;
  }

  function cardMeta(r) {
    if (!r) return 'waiting';
    if (r.status === 'queued') return 'waiting';
    if (r.status === 'checking') return 'probing…';
    const bits = [];
    if (r.httpStatus) bits.push('HTTP ' + r.httpStatus);
    if (typeof r.elapsedMs === 'number') bits.push((r.elapsedMs / 1000).toFixed(1) + 's');
    if (r.cached) bits.push('cached');
    return bits.join(' · ') || (r.reason || 'done');
  }

  function renderCards() {
    const grid = q('#scan-results');
    const empty = q('#scan-empty');
    if (!grid) return;
    const ids = Scan.state.activePlatforms;
    if (!ids.length) {
      grid.classList.add('hidden');
      grid.innerHTML = '';
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');
    grid.classList.remove('hidden');
    grid.innerHTML = ids.map((id) => {
      const p = BY_ID.get(id);
      const r = Scan.state.results[id];
      const st = r ? (r.status || 'queued') : 'queued';
      const cls = CLS[st] || 'queued';
      const url = r && r.url ? r.url : (Scan.state.handle ? profileUrl(p, Scan.state.handle) : '');
      const showOpen = url && (st === 'found' || st === 'unknown');
      const badge = BADGE[st] || 'QUEUED';
      return '<div class="scan-card st-' + cls + '" data-platform="' + p.id + '" title="' + esc((r && r.reason) || '') + '">' +
        '<div class="sc-top"><span class="sc-code">' + p.code + '</span><span class="sc-name">' + esc(p.label) + '</span><span class="sc-badge">' + badge + '</span></div>' +
        '<div class="sc-url">' + esc(displayUrl(url) || '—') + '</div>' +
        '<div class="sc-bottom"><span class="sc-meta">' + esc(cardMeta(r)) + '</span>' +
        (showOpen ? '<a class="sc-open" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">OPEN ↗</a>' : '') +
        '</div></div>';
    }).join('');
  }

  function updateSummary() {
    const sum = q('#scan-summary');
    const fill = q('#scan-progress-fill');
    const st = Scan.state;
    if (!sum) return;
    if (!st.activePlatforms.length) {
      sum.innerHTML = '';
      if (fill) fill.style.width = '0%';
      updateActionButtons();
      return;
    }
    const c = counts();
    const elapsed = st.running || st.startedAt ? ((st.running ? performance.now() : st.finishedAt || performance.now()) - st.startedAt) / 1000 : 0;
    sum.innerHTML =
      '<span class="sum-total">@' + esc(st.handle) + '</span>' +
      '<span class="sum-item found">FOUND <b>' + c.found + '</b></span>' +
      '<span class="sum-item notfound">NOT FOUND <b>' + c.not_found + '</b></span>' +
      '<span class="sum-item unknown">UNKNOWN <b>' + c.unknown + '</b></span>' +
      '<span class="sum-item dim">INVALID <b>' + c.invalid + '</b></span>' +
      '<span class="sum-time">' + (st.running ? c.done + '/' + c.total + ' probed · ' : '') + elapsed.toFixed(1) + 's</span>';
    if (fill) fill.style.width = (c.total ? Math.round((c.done / c.total) * 100) : 0) + '%';
    updateActionButtons(c);
  }

  function updateActionButtons(c) {
    c = c || counts();
    const canSave = c.found > 0 && !Scan.state.running;
    const save = q('#scan-save');
    const copy = q('#scan-copy');
    if (save) { save.disabled = !canSave; save.textContent = '＋ Save ' + c.found + ' found to vault'; }
    if (copy) copy.disabled = c.found === 0;
  }

  function setBusyUI(running) {
    const run = q('#scan-run');
    const stop = q('#scan-stop');
    if (run) {
      run.disabled = running;
      run.innerHTML = running ? '<span class="spinner"></span> Scanning…' : '⌁ Scan';
    }
    if (stop) stop.classList.toggle('hidden', !running);
  }

  /* ---------------- scanning ---------------- */
  function stop() {
    if (!Scan.state.running) return;
    Scan.state.scanId++;
    Scan.state.running = false;
    Scan.state.finishedAt = performance.now();
    for (const id of Scan.state.activePlatforms) {
      const r = Scan.state.results[id];
      if (r && (r.status === 'queued' || r.status === 'checking')) {
        Scan.state.results[id] = { status: 'unknown', url: r.url || profileUrl(BY_ID.get(id), Scan.state.handle), reason: 'Scan stopped before this platform responded' };
      }
    }
    setBusyUI(false);
    renderCards();
    updateSummary();
    log('> scan stopped by user', 'err');
  }

  async function run(rawHandle) {
    const st = Scan.state;
    if (st.running) return;
    const input = q('#scan-handle');
    let handle = String(rawHandle == null ? (input ? input.value : '') : rawHandle).trim().replace(/^@+/, '');
    if (input) input.value = handle;
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(handle)) {
      log('Invalid handle — use letters, digits, dot, dash or underscore (max 40 characters).', 'err');
      if (input) { input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 450); input.focus(); }
      return;
    }
    if (!scanAvailable()) {
      refreshMode();
      log(SCAN_UNAVAILABLE_MSG, 'err');
      return;
    }
    const queue = PLATFORMS.filter((p) => st.selected.has(p.id)).map((p) => p.id);
    if (!queue.length) {
      log('No platforms selected — enable at least one chip first.', 'err');
      return;
    }
    const token = ++st.scanId;
    st.running = true;
    st.handle = handle;
    st.results = {};
    st.activePlatforms = queue.slice();
    st.startedAt = performance.now();
    st.finishedAt = 0;
    for (const id of queue) st.results[id] = { status: 'queued', url: profileUrl(BY_ID.get(id), handle) };

    const logEl = q('#scan-log');
    if (logEl) logEl.innerHTML = '';
    log('> scan @' + handle + ' across ' + queue.length + ' platform' + (queue.length === 1 ? '' : 's') + ' (LeakedWiki.site)', 'head');
    setBusyUI(true);
    renderCards();
    updateSummary();

    let idx = 0;
    const worker = async () => {
      while (st.running && token === st.scanId) {
        const my = idx++;
        if (my >= queue.length) break;
        const pid = queue[my];
        const p = BY_ID.get(pid);
        st.results[pid] = { status: 'checking', url: profileUrl(p, handle) };
        renderCards();
        updateSummary();
        const t0 = performance.now();
        let res;
        try {
          const resp = await fetch(apiUrl('/api/scan/username?platform=' + encodeURIComponent(pid) + '&handle=' + encodeURIComponent(handle)), { cache: 'no-store' });
          let data = null;
          try { data = await resp.json(); } catch (e) { data = null; }
          if (!resp.ok) {
            res = { status: 'unknown', url: profileUrl(p, handle), httpStatus: resp.status, reason: (data && data.error) || ('HTTP ' + resp.status) };
          } else {
            res = data || { status: 'unknown', url: profileUrl(p, handle), reason: 'Empty response' };
          }
        } catch (err) {
          res = { status: 'unknown', url: profileUrl(p, handle), reason: 'Local server unreachable' };
        }
        if (token !== st.scanId) return;
        res.elapsedMs = Math.round(performance.now() - t0);
        st.results[pid] = res;
        logResult(pid, res);
        renderCards();
        updateSummary();
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
    if (token !== st.scanId) return;
    st.running = false;
    st.finishedAt = performance.now();
    setBusyUI(false);
    renderCards();
    updateSummary();
    const c = counts();
    log('> done — ' + c.found + ' found · ' + c.not_found + ' not found · ' + c.unknown + ' unknown · ' + c.invalid + ' invalid', 'head');
  }

  /* ---------------- save / copy ---------------- */
  async function saveFound() {
    const st = Scan.state;
    const V = v();
    if (!st.handle || st.running) return;
    const found = PLATFORMS.filter((p) => st.results[p.id] && st.results[p.id].status === 'found');
    if (!found.length) { toast('No found profiles to save yet', 'error'); return; }
    const btn = q('#scan-save');
    if (btn) btn.disabled = true;
    try {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = U.fmtDate(U.nowISO()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
      const handle = st.handle;
      let handleNote = V.byTitle(handle);
      const lines = [];
      for (const p of found) {
        const r = st.results[p.id];
        const url = r.url || profileUrl(p, handle);
        let urlNote = V.byTitle(url);
        if (!urlNote) {
          try {
            urlNote = await V.createNote({
              title: url, type: 'url', tags: ['scan'],
              attrs: { platform: p.label, status: 'Found in handle scan', source: 'leakedwiki.site' },
              body: 'Profile for [[' + handle + ']] on ' + p.label + '.\n\nFound by LeakedWiki.site handle scan on ' + stamp + '.'
            });
          } catch (err) {
            urlNote = V.byTitle(url);
            if (!urlNote) { console.warn('Could not save profile', url, err); continue; }
          }
        }
        lines.push('- ' + p.label + ': [[' + urlNote.title + ']]');
      }
      const section = '## Scan ' + stamp + '\n' + found.length + ' profile' + (found.length === 1 ? '' : 's') +
        ' found for `' + handle + '` via leakedwiki.site.\n\n' + lines.join('\n');
      const attrsPatch = {
        platforms: found.map((p) => p.label).join(', '),
        found: String(found.length),
        lastScan: stamp,
        source: 'leakedwiki.site handle scan'
      };
      if (!handleNote) {
        handleNote = await V.createNote({
          title: handle, type: 'username', tags: ['scan'], attrs: attrsPatch,
          body: 'Handle scanned with LeakedWiki.site.\n\n' + section + '\n'
        });
      } else {
        handleNote.attrs = Object.assign({}, handleNote.attrs || {}, attrsPatch);
        handleNote.tags = A.vaultUtil.sanitizeTags((handleNote.tags || []).concat(['scan']));
        const prev = (handleNote.body || '').replace(/\s+$/, '');
        handleNote.body = prev + (prev ? '\n\n' : '') + section + '\n';
        V.scheduleSave(handleNote);
        await V.flush();
      }
      A.app.refreshSidebar();
      A.app.openNote(handleNote.id, { force: true });
      toast('Saved @' + handle + ' + ' + found.length + ' profile' + (found.length === 1 ? '' : 's') + ' to vault');
    } catch (err) {
      toast('Could not save scan: ' + ((err && err.message) || err), 'error', 4500);
    } finally {
      updateSummary();
    }
  }

  async function copyLinks() {
    const st = Scan.state;
    const urls = PLATFORMS.filter((p) => st.results[p.id] && st.results[p.id].status === 'found')
      .map((p) => st.results[p.id].url || profileUrl(p, st.handle));
    if (!urls.length) { toast('No found profile links yet', 'error'); return; }
    const ok = await U.copyText(urls.join('\n'));
    toast(ok ? 'Copied ' + urls.length + ' profile link' + (urls.length === 1 ? '' : 's') : 'Copy failed', ok ? 'info' : 'error');
  }

  /* ---------------- name → handles ---------------- */
  function generateCandidates(raw) {
    const base = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const tokens = base.split(/[^a-z0-9]+/).filter(Boolean);
    if (!tokens.length) return [];
    const out = [];
    const seen = new Set();
    const add = (s) => {
      s = String(s || '').replace(/[^a-z0-9._-]/g, '');
      if (s.length < 2 || s.length > 40) return;
      const k = s.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push(s);
    };
    if (tokens.length === 1) {
      const n = tokens[0];
      [n, n + '1', n + '7', n + '88', n + '99', n + '2024', n + '2025', n + '2026', 'real' + n, 'the' + n,
        n + '_official', n + 'official', n + '_hq', n + '.official'].forEach(add);
      return out;
    }
    const f = tokens[0];
    const l = tokens[tokens.length - 1];
    const fi = f[0];
    const li = l[0];
    const rest = tokens.slice(1).join('');
    const candidates = [
      f + l, f + '.' + l, f + '_' + l, f + '-' + l,
      fi + l, fi + '.' + l, fi + '_' + l,
      f + li, f + '.' + li, f + '_' + li,
      l + f, l + '.' + f, l + '_' + f, l + '-' + f,
      tokens.join(''), tokens.join('.'),
      f + rest
    ];
    if (tokens.length > 2) {
      candidates.push(f + tokens.slice(1, -1).map((t) => t[0]).join('') + l);
      candidates.push(f + tokens.slice(1, -1).join('') + l);
    }
    candidates.push(f, l);
    candidates.forEach(add);
    return out;
  }

  function renderNamePivots(raw) {
    const el = q('#name-pivots');
    if (!el) return;
    const base = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const tokens = base.split(/[^a-z0-9]+/).filter(Boolean);
    const single = tokens.length === 1;
    const cleaned = raw.trim().replace(/^@+/, '');
    const enc = encodeURIComponent;
    const quote = enc('"' + raw.trim() + '"');
    const qh = enc(cleaned);
    const groups = [
      { title: 'Web search', links: [
        ['Google', 'https://www.google.com/search?q=' + quote],
        ['Bing', 'https://www.bing.com/search?q=' + quote],
        ['DuckDuckGo', 'https://duckduckgo.com/?q=' + quote],
        ['Google News', 'https://news.google.com/search?q=' + quote],
        ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search=' + qh]
      ] },
      single
        ? { title: 'Nickname pivots', links: [
            ['WhatsMyName', 'https://whatsmyname.app/?q=' + qh],
            ['GitHub users', 'https://github.com/search?q=' + qh + '&type=users'],
            ['Google (no quotes)', 'https://www.google.com/search?q=' + qh]
          ] }
        : { title: 'People search', links: [
            ['LinkedIn people', 'https://www.linkedin.com/search/results/people/?keywords=' + qh],
            ['X people', 'https://x.com/search?q=' + qh + '&f=user'],
            ['Facebook people', 'https://www.facebook.com/search/people/?q=' + qh],
            ['TruePeopleSearch (US)', 'https://www.truepeoplesearch.com/results?name=' + qh]
          ] }
    ];
    el.innerHTML = '<div class="np-title">Search pivots for “' + esc(raw.trim()) + '”</div>' +
      groups.map((g) => '<div class="pivot-group"><div class="pivot-title">' + esc(g.title) + '</div><div class="pivot-links">' +
        g.links.map((l) => '<a class="pivot-link" href="' + esc(l[1]) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(l[0]) + '</span><span class="ext">↗</span></a>').join('') +
        '</div></div>').join('');
  }

  function onGenerateName() {
    const input = q('#name-input');
    const raw = input ? input.value.trim() : '';
    if (!raw) {
      if (input) { input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 450); input.focus(); }
      return;
    }
    const list = generateCandidates(raw);
    renderNamePivots(raw);
    const host = q('#name-candidates');
    if (!host) return;
    if (!list.length) {
      host.innerHTML = '<div class="dash-empty small">No usable handle candidates — use letters, digits and spaces or punctuation between name parts.</div>';
      return;
    }
    host.innerHTML =
      '<div class="np-title">' + list.length + ' candidate handles <span class="np-hint">click SCAN to probe one</span></div>' +
      '<div class="cand-grid">' + list.map((h) =>
        '<div class="cand-row"><span class="cand-handle">@' + esc(h) + '</span>' +
        '<span class="cand-actions"><button type="button" class="btn tiny cand-copy" data-cand-copy="' + esc(h) + '">COPY</button>' +
        '<button type="button" class="btn tiny primary cand-scan" data-cand-scan="' + esc(h) + '">SCAN →</button></span></div>'
      ).join('') + '</div>';
  }

  /* ---------------- phone scan ---------------- */
  function phoneEls() {
    return {
      input: q('#phone-input'), country: q('#phone-country'),
      run: q('#phone-run'), stop: q('#phone-stop'),
      summary: q('#phone-summary'), signals: q('#phone-signals'),
      mentions: q('#phone-mentions'), pivots: q('#phone-pivots'),
      saveBox: q('#phone-save-box')
    };
  }

  function initPhoneCountry() {
    const sel = q('#phone-country');
    if (!sel || sel.options.length) return;
    sel.innerHTML = PHONE_COUNTRIES.map(([code, label]) =>
      '<option value="' + code + '"' + (code === 'DE' ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }

  /* ----- info-block parser: reads pasted contact / profile blocks ----- */
  const COUNTRY_WORDS = [
    'germany', 'deutschland', 'austria', 'österreich', 'switzerland', 'schweiz', 'suisse', 'france',
    'frankreich', 'netherlands', 'niederlande', 'belgium', 'belgien', 'luxembourg', 'luxemburg', 'poland',
    'polen', 'czechia', 'tschechien', 'spain', 'spanien', 'italy', 'italien', 'portugal', 'uk',
    'united kingdom', 'great britain', 'england', 'usa', 'united states', 'canada', 'australia',
    'new zealand', 'türkiye', 'turkey', 'türkei', 'sweden', 'schweden', 'norway', 'norwegen', 'denmark',
    'dänemark', 'finland', 'ireland', 'irland', 'russia', 'russland', 'ukraine', 'india', 'indien',
    'china', 'japan', 'brazil', 'brasilien', 'mexico', 'mexiko', 'south africa', 'südafrika',
    'united arab emirates', 'uae', 'israel', 'saudi arabia'
  ];

  function parsePhoneBlock(text) {
    const out = { phones: [], nickname: '', city: '', country: '', name: '', tags: [] };
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const pushPhone = (value) => {
      const cleaned = String(value || '').replace(/^[\s:–-]+|[\s,;]+$/g, '').trim();
      const digits = cleaned.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) return;
      if (out.phones.some((p) => p.digits === digits)) return;
      out.phones.push({ value: cleaned, digits: digits });
    };
    const phoneRe = /\+?\d[\d\s().\/-]{5,}\d/g;
    const addTag = (tag) => {
      const t = String(tag || '').trim();
      if (t && !out.tags.some((x) => x.toLowerCase() === t.toLowerCase())) out.tags.push(t);
    };
    const isCountry = (v) => COUNTRY_WORDS.includes(String(v || '').trim().toLowerCase());
    for (const rawLine of lines) {
      let line = rawLine.replace(/^[-•*]\s*/, '').trim();
      if (!line) continue;
      // [[wiki-tag]] name markers, e.g. [[mert]]
      const tagRe = /\[\[([^\[\]\n]{1,80})\]\]/g;
      let tm;
      let hadTags = false;
      while ((tm = tagRe.exec(line))) { hadTags = true; addTag(tm[1]); }
      if (hadTags) {
        line = line.replace(tagRe, ' ').trim();
        if (!line) continue;
      }
      let m;
      if ((m = line.match(/^(?:phone(?:\s*number)?|number|tel(?:ephone)?|telefon(?:nummer)?|mobile|mobil|handy|cell)\b\s*[:\-–]?\s*(.*)$/i))) {
        const rest = m[1].trim();
        if (rest) {
          const found = rest.match(phoneRe);
          if (found && found.length) found.forEach(pushPhone);
        }
        continue;
      }
      if ((m = line.match(/^(?:nicknames?|nick|alias(?:es)?|username|handle|spitzname)\b\s*[:\-–]?\s*(.*)$/i))) {
        if (m[1].trim() && !out.nickname) out.nickname = m[1].trim();
        continue;
      }
      if ((m = line.match(/^(?:city|town|ort|stadt|wohnort)\b\s*[:\-–]?\s*(.*)$/i))) {
        const value = m[1].trim();
        if (value) {
          if (isCountry(value)) { if (!out.country) out.country = value; }
          else if (!out.city) out.city = value;
        }
        continue;
      }
      if ((m = line.match(/^(?:country|land|staat)\b\s*[:\-–]?\s*(.*)$/i))) {
        if (m[1].trim()) out.country = m[1].trim();
        continue;
      }
      if ((m = line.match(/^(?:name|full name|owner|label|person)\b\s*[:\-–]?\s*(.*)$/i))) {
        if (m[1].trim() && !out.name) out.name = m[1].trim();
        continue;
      }
      // bare lines: phone numbers, country names or city candidates
      const phoneMatches = line.match(phoneRe);
      if (phoneMatches && phoneMatches.length) {
        phoneMatches.forEach(pushPhone);
        continue;
      }
      const stripped = line.replace(/[.]/g, '').trim();
      if (!stripped) continue;
      if (isCountry(stripped)) { if (!out.country) out.country = stripped; continue; }
      if (/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' .-]{1,40}$/.test(stripped) && !out.city) out.city = stripped;
    }
    if (!out.name && out.tags.length) out.name = out.tags[0];
    const titleCase = (s) => String(s || '').replace(/\b([a-zà-ÿ])/g, (mm) => mm.toUpperCase());
    if (out.city && out.city === out.city.toLowerCase()) out.city = titleCase(out.city);
    return out;
  }

  function renderPhoneBlock(parsed) {
    const el = q('#phone-block-result');
    if (!el) return;
    if (!parsed || (!parsed.phones.length && !parsed.nickname && !parsed.city && !parsed.country && !parsed.name)) {
      el.innerHTML = '<div class="pb-empty">Nothing recognised — paste lines like <code>phone number +49 …</code>, <code>nickname …</code> or <code>city …</code>.</div>';
      return;
    }
    const bits = [];
    if (parsed.name) bits.push(['name', parsed.name]);
    if (parsed.nickname) bits.push(['nickname', parsed.nickname]);
    if (parsed.city) bits.push(['city', parsed.city]);
    if (parsed.country) bits.push(['country', parsed.country]);
    if (parsed.tags.length) bits.push(['tag', '[[' + parsed.tags[0] + ']]']);
    let html = '<div class="pb-fields">' + bits.map((b) => '<span class="pb-chip"><i>' + esc(b[0]) + '</i>' + esc(b[1]) + '</span>').join('') + '</div>';
    if (parsed.phones.length) {
      html += '<div class="pb-numbers">' + parsed.phones.map((p) =>
        '<span class="pb-number"><code>' + esc(p.value) + '</code><button type="button" class="btn tiny primary" data-pb-scan="' + esc(p.value) + '">SCAN →</button></span>').join('') + '</div>';
    } else {
      html += '<div class="pb-empty">No phone number found in the block.</div>';
    }
    el.innerHTML = html;
  }

  function applyPhoneBlockParsed(parsed) {
    if (!parsed) return;
    const first = parsed.phones[0];
    if (first) { const inp = q('#phone-input'); if (inp) inp.value = first.value; }
    const setVal = (sel, value) => { const el = q(sel); if (el && value) el.value = value; };
    setVal('#phone-f-nickname', parsed.nickname);
    setVal('#phone-f-city', parsed.city);
    setVal('#phone-f-label', parsed.name);
    if (parsed.phones.length) {
      log('BLOCK → ' + parsed.phones.length + ' number' + (parsed.phones.length === 1 ? '' : 's') +
        (parsed.name ? ' · name ' + parsed.name : '') + (parsed.nickname ? ' · nickname ' + parsed.nickname : '') +
        (parsed.city ? ' · city ' + parsed.city : '') + (parsed.country ? ' · country ' + parsed.country : ''), 'dim');
    }
  }

  async function onParsePhoneBlock() {
    const text = ((q('#phone-block') || {}).value || '').trim();
    if (!text) { toast('Paste an info block first', 'error'); return; }
    const parsed = parsePhoneBlock(text);
    Scan.state.phoneBlock = parsed;
    renderPhoneBlock(parsed);
    applyPhoneBlockParsed(parsed);
    if (!parsed.phones.length) { toast('No phone number recognised in the block', 'error'); return; }
    const auto = !!(q('#phone-block-auto') && q('#phone-block-auto').checked);
    if (auto) {
      for (const p of parsed.phones) {
        const inp = q('#phone-input');
        if (inp) inp.value = p.value;
        await runPhone(p.value);
      }
    }
  }

  function phoneSignalCards(d) {
    const web = d.web || {};
    const cards = [];
    const push = (code, name, cls, badge, line, meta) => cards.push({ code, name, cls, badge, line, meta });
    push('FMT', 'Number format', d.valid ? 'found' : 'invalid', d.valid ? 'VALID' : 'INVALID',
      d.e164 || d.input || '—',
      d.valid ? ('E.164 · ' + d.nsnLength + ' digits after +' + d.countryCode) : (d.reason || 'Not valid'));
    push('LIN', 'Line type', d.lineType !== 'unknown' ? 'found' : 'unknown', d.lineType !== 'unknown' ? 'FOUND' : 'UNKNOWN',
      d.lineLabel || 'Unknown', d.lineType !== 'unknown' ? 'inferred offline from prefix' : 'no prefix rule matched');
    push('CAR', 'Carrier (prefix)', d.carrier ? 'found' : 'unknown', d.carrier ? 'FOUND' : 'UNKNOWN',
      d.carrier || '—', d.carrierBasis || 'no public prefix match');
    push('REG', 'Region / city', d.region ? 'found' : 'unknown', d.region ? 'FOUND' : 'UNKNOWN',
      d.region || '—', d.regionBasis || (d.lineType === 'mobile' ? 'mobile numbers carry no area code' : 'no area-code match in table'));
    const ws = web.status || 'unknown';
    const webSkipped = ws === 'unknown' && /skipped/i.test(web.reason || '');
    const wcls = webSkipped ? 'invalid' : (ws === 'found' ? 'found' : ws === 'not_found' ? 'notfound' : ws === 'invalid' ? 'invalid' : 'unknown');
    const wbadge = webSkipped ? 'SKIPPED' : (ws === 'found' ? 'FOUND' : ws === 'not_found' ? 'NOT FOUND' : ws === 'invalid' ? 'INVALID' : 'UNKNOWN');
    const list = web.mentions || [];
    push('WEB', 'Public web mentions', wcls, wbadge,
      list.length ? (list.length + ' page' + (list.length === 1 ? '' : 's')) : (webSkipped ? 'option off' : 'no public page'),
      web.reason || 'Bing public web lookup');
    return cards.map((c) => '<div class="scan-card st-' + c.cls + '" title="' + esc(c.meta) + '">' +
      '<div class="sc-top"><span class="sc-code sc-code-wide">' + c.code + '</span><span class="sc-name">' + esc(c.name) + '</span><span class="sc-badge">' + c.badge + '</span></div>' +
      '<div class="sc-url">' + esc(c.line) + '</div>' +
      '<div class="sc-bottom"><span class="sc-meta">' + esc(c.meta) + '</span></div></div>').join('');
  }

  function renderPhone(d) {
    const e = phoneEls();
    if (!e.summary) return;
    if (!d) {
      e.summary.classList.add('hidden'); e.summary.innerHTML = '';
      if (e.signals) { e.signals.classList.add('hidden'); e.signals.innerHTML = ''; }
      if (e.mentions) { e.mentions.classList.add('hidden'); e.mentions.innerHTML = ''; }
      if (e.pivots) e.pivots.innerHTML = '';
      if (e.saveBox) e.saveBox.classList.add('hidden');
      return;
    }
    const web = d.web || {};
    const mentions = web.mentions || [];
    const webSkipped = (web.status || 'unknown') === 'unknown' && /skipped/i.test(web.reason || '');
    const facts = [
      ['International', d.international || '—'],
      ['National', d.national || '—'],
      ['E.164', d.e164 || '—'],
      ['Country', (d.country || '—') + (d.iso ? ' · ' + d.iso : '') + (d.countryCode ? ' · +' + d.countryCode : '')],
      ['Line type', d.lineLabel || 'Unknown'],
      ['Carrier', d.carrier ? d.carrier + ' (prefix ' + (d.ndc || '?') + ')' : '—'],
      ['Region', d.region || '—'],
      ['Web mentions', mentions.length ? (mentions.length + ' public page' + (mentions.length === 1 ? '' : 's')) : (webSkipped ? 'skipped (option off)' : (web.status === 'not_found' ? 'none found' : (String(web.status || 'unknown').replace('_', ' '))))]
    ];
    e.summary.classList.remove('hidden');
    e.summary.innerHTML =
      '<div class="pc-head">' +
        '<div class="pc-main"><div class="pc-number">' + esc(d.valid ? d.international : (d.input || d.e164 || '—')) + '</div>' +
        '<div class="pc-sub">' + esc([d.country, d.lineLabel, d.carrier, d.region].filter(Boolean).join(' · ') || 'Unknown number') +
        (d.cached ? ' · <span class="pc-cached">cached</span>' : '') + '</div></div>' +
        '<div class="pc-badges"><span class="pc-badge ' + (d.valid ? 'ok' : 'bad') + '">' + (d.valid ? 'VALID' : 'INVALID') + '</span>' +
        (d.lineType && d.lineType !== 'unknown' ? '<span class="pc-badge">' + esc(d.lineLabel || d.lineType) + '</span>' : '') + '</div>' +
      '</div>' +
      (d.reason ? '<div class="pc-reason">' + esc(d.reason) + '</div>' : '') +
      '<div class="pc-grid">' + facts.map((f) => '<div class="pc-fact"><span class="pc-k">' + esc(f[0]) + '</span><span class="pc-v">' + esc(f[1]) + '</span></div>').join('') + '</div>';
    if (e.signals) { e.signals.classList.remove('hidden'); e.signals.innerHTML = phoneSignalCards(d); }
    if (e.mentions) {
      const webSkipped = (web.status || 'unknown') === 'unknown' && /skipped/i.test(web.reason || '');
      if (webSkipped) {
        e.mentions.classList.add('hidden');
        e.mentions.innerHTML = '';
      } else if (web.status === 'found' && mentions.length) {
        e.mentions.classList.remove('hidden');
        e.mentions.innerHTML = '<div class="pm-title">Public web mentions <span class="np-hint">unverified public snippets · open to verify</span></div>' +
          mentions.map((m) => '<a class="pm-item" href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' +
            '<div class="pm-head"><span class="pm-src">' + esc(m.source || 'web') + '</span><span class="pm-name">' + esc(m.title || m.url) + '</span></div>' +
            (m.snippet ? '<div class="pm-snip">' + esc(m.snippet) + '</div>' : '') +
            '<div class="pm-url">' + esc(displayUrl(m.url)) + '</div></a>').join('');
      } else {
        e.mentions.classList.remove('hidden');
        e.mentions.innerHTML = '<div class="pm-empty"><b>WEB · ' + esc(String(web.status || 'unknown').toUpperCase().replace('_', ' ')) + '</b> ' + esc(web.reason || 'No web mention result') + '</div>';
      }
    }
    if (e.pivots) {
      const groups = d.pivots || [];
      e.pivots.innerHTML = groups.length ? '<div class="np-title">Lookup pivots <span class="np-hint">opens the external site in a new tab</span></div>' +
        groups.map((g) => '<div class="pivot-group"><div class="pivot-title">' + esc(g.group) + '</div><div class="pivot-links">' +
          (g.links || []).map((l) => '<a class="pivot-link" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(l.label) + '</span><span class="ext">↗</span></a>').join('') +
          '</div></div>').join('') : '';
    }
    if (e.saveBox) e.saveBox.classList.toggle('hidden', !d.valid);
    const copy = q('#phone-copy');
    if (copy) copy.disabled = !d.valid;
  }

  function setPhoneBusy(running) {
    const e = phoneEls();
    if (e.run) {
      e.run.disabled = running;
      e.run.innerHTML = running ? '<span class="spinner"></span> Scanning…' : '⌁ Scan number';
    }
    if (e.stop) e.stop.classList.toggle('hidden', !running);
  }

  function stopPhone() {
    const st = Scan.state;
    if (!st.phoneRunning) return;
    st.phoneToken++;
    st.phoneRunning = false;
    if (st.phoneCtrl) { try { st.phoneCtrl.abort(); } catch (err) { /* ignore */ } st.phoneCtrl = null; }
    setPhoneBusy(false);
    log('> phone scan stopped by user', 'err');
  }

  async function runPhone(rawNumber) {
    const st = Scan.state;
    if (st.phoneRunning) return;
    const e = phoneEls();
    const number = String(rawNumber == null ? (e.input ? e.input.value : '') : rawNumber).trim();
    if (e.input) e.input.value = number;
    if (!/^\+?[\d\s().\-/]{5,30}$/.test(number)) {
      log('Invalid phone number — use digits, spaces and an optional leading + (e.g. +49 176 46172196).', 'err');
      if (e.input) { e.input.classList.add('shake'); setTimeout(() => e.input.classList.remove('shake'), 450); e.input.focus(); }
      return;
    }
    if (!scanAvailable()) {
      refreshMode();
      log(SCAN_UNAVAILABLE_MSG, 'err');
      return;
    }
    const country = e.country ? e.country.value : 'DE';
    const webOn = !(q('#phone-opt-web') && !q('#phone-opt-web').checked);
    const token = ++st.phoneToken;
    st.phoneRunning = true;
    st.phoneInput = number;
    st.phoneCountry = country;
    st.phoneData = null;
    renderPhone(null);
    const logEl = q('#scan-log');
    if (logEl) logEl.innerHTML = '';
    log('> phone scan ' + number + (number.startsWith('+') ? '' : ' (default country ' + country + ')') +
      (webOn ? '' : ' · web mentions off') + ' (LeakedWiki.site)', 'head');
    setPhoneBusy(true);
    const t0 = performance.now();
    let data = null;
    let errMsg = '';
    st.phoneCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    try {
      const url = apiUrl('/api/scan/phone?number=' + encodeURIComponent(number) + '&country=' + encodeURIComponent(country) + '&web=' + (webOn ? '1' : '0'));
      const resp = await fetch(url, { cache: 'no-store', signal: st.phoneCtrl ? st.phoneCtrl.signal : undefined });
      let bodyJson = null;
      try { bodyJson = await resp.json(); } catch (err) { bodyJson = null; }
      if (!resp.ok) errMsg = (bodyJson && bodyJson.error) || ('HTTP ' + resp.status);
      else if (!bodyJson) errMsg = 'Empty response from local server';
      else data = bodyJson;
    } catch (err) {
      if (token !== st.phoneToken) return;
      errMsg = (err && err.name === 'AbortError') ? '' : 'Local server unreachable';
    }
    if (token !== st.phoneToken) return;
    st.phoneRunning = false;
    st.phoneCtrl = null;
    setPhoneBusy(false);
    if (errMsg || !data) {
      log('PHONE → ERROR · ' + (errMsg || 'no data'), 'err');
      toast('Phone scan failed: ' + (errMsg || 'no data'), 'error', 4500);
      return;
    }
    data.elapsedMs = Math.round(performance.now() - t0);
    st.phoneData = data;
    renderPhone(data);
    log('FMT   → ' + (data.valid ? 'VALID' : 'INVALID') + ' · ' + (data.e164 || data.input) + (data.country ? ' · ' + data.country : '') + ' · ' + data.elapsedMs + 'ms', data.valid ? 'ok' : 'err');
    if (data.lineLabel && data.lineLabel !== 'Unknown') log('LIN   → ' + String(data.lineLabel).toUpperCase() + (data.carrier ? ' · ' + data.carrier : ''), 'ok');
    if (data.region) log('REG   → ' + String(data.region).toUpperCase(), 'ok');
    const web = data.web || {};
    log('WEB   → ' + String(web.status || 'unknown').toUpperCase().replace('_', ' ') + (web.reason ? ' · ' + web.reason : ''),
      web.status === 'found' ? 'ok' : web.status === 'not_found' ? 'dim' : 'warn');
    if (data.cached) log('CACHE → web mention result reused (5 min TTL)', 'dim');
    return data;
  }

  async function copyPhoneLinks() {
    const d = Scan.state.phoneData;
    if (!d) { toast('No phone scan result to copy yet', 'error'); return; }
    const urls = [];
    for (const g of (d.pivots || [])) for (const l of (g.links || [])) urls.push(l.url);
    for (const m of ((d.web && d.web.mentions) || [])) urls.push(m.url);
    if (!urls.length) { toast('No links to copy yet', 'error'); return; }
    const ok = await U.copyText(urls.join('\n'));
    toast(ok ? 'Copied ' + urls.length + ' link' + (urls.length === 1 ? '' : 's') : 'Copy failed', ok ? 'info' : 'error');
  }

  async function savePhone() {
    const st = Scan.state;
    const d = st.phoneData;
    const V = v();
    if (!d || st.phoneRunning) return;
    if (!d.valid) { toast('Fix the number before saving — it is not valid', 'error'); return; }
    const lockOn = !!(q('#phone-f-lock') && q('#phone-f-lock').checked);
    const pass = ((q('#phone-f-pass') || {}).value || '');
    const pass2 = ((q('#phone-f-pass2') || {}).value || '');
    const hint = ((q('#phone-f-hint') || {}).value || '').trim();
    if (lockOn) {
      if (!(A.NoteLock && A.NoteLock.sealPayload)) { toast('Password lock is unavailable — js/lock.js did not load', 'error'); return; }
      if (pass.length < A.NoteLock.MIN_PASSWORD) { toast('Password must be at least ' + A.NoteLock.MIN_PASSWORD + ' characters', 'error'); return; }
      if (pass !== pass2) { toast('Passwords do not match', 'error'); return; }
    }
    const btn = q('#phone-save');
    if (btn) btn.disabled = true;
    try {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = U.fmtDate(U.nowISO()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
      const nick = ((q('#phone-f-nickname') || {}).value || '').trim();
      const city = ((q('#phone-f-city') || {}).value || '').trim();
      const label = ((q('#phone-f-label') || {}).value || '').trim();
      const tags = A.vaultUtil.sanitizeTags(U.parseList((((q('#phone-f-tags') || {}).value) || 'scan')));
      if (!tags.includes('scan')) tags.unshift('scan');
      if (lockOn && !tags.includes('locked')) tags.push('locked');
      const web = d.web || {};
      const mentions = web.mentions || [];
      const lines = [];
      lines.push('- International: `' + d.international + '`');
      lines.push('- National: `' + d.national + '`');
      lines.push('- Country: ' + d.country + ' (' + d.iso + ', +' + d.countryCode + ')');
      lines.push('- Line type: ' + d.lineLabel + (d.lineType !== 'unknown' ? ' *(prefix estimate, offline)*' : ''));
      if (d.carrier) lines.push('- Carrier: ' + d.carrier + (d.carrierBasis ? ' *(' + d.carrierBasis + ')*' : ''));
      if (d.region) lines.push('- Region: ' + d.region + (d.regionBasis ? ' *(' + d.regionBasis + ')*' : ''));
      if (nick) lines.push('- Nickname: **' + nick + '**');
      if (city) lines.push('- City: **' + city + '**');
      if (label) lines.push('- Name / owner label: **' + label + '**');
      lines.push('- Public web mentions: ' + (mentions.length ? mentions.length + ' via Bing' : 'none found (' + (web.reason || web.status || 'unknown') + ')'));
      if (mentions.length) {
        lines.push('');
        lines.push('### Web mentions (unverified public snippets)');
        for (const m of mentions) {
          const title = String(m.title || m.url).replace(/[\[\]\n]/g, ' ').slice(0, 110);
          const snip = String(m.snippet || '').replace(/\s+/g, ' ').slice(0, 240);
          lines.push('- [' + title + '](' + m.url + ')' + (snip ? ' — ' + snip : ''));
        }
      }
      const section = '## Phone scan ' + stamp + '\n' + lines.join('\n');
      const attrsPatch = {};
      const rawPatch = {
        e164: d.e164, country: d.country, iso: d.iso, callingCode: '+' + d.countryCode,
        lineType: d.lineLabel, carrier: d.carrier, region: d.region, nickname: nick, city: city,
        owner: label, lastScan: stamp, source: 'leakedwiki.site phone scan'
      };
      Object.keys(rawPatch).forEach((k) => { if (rawPatch[k]) attrsPatch[k] = rawPatch[k]; });
      let note = V.byTitle(d.e164);
      let lockedNow = false;
      if (note && A.NoteLock && A.NoteLock.isLocked(note) && !lockOn) {
        toast('A locked note exists for this number — tick “Lock note with password” and enter its password to update it', 'error', 6000);
        return;
      }
      if (lockOn) {
        let plainAttrs;
        let plainBody;
        if (note) {
          if (A.NoteLock.isLocked(note)) {
            let prev;
            try { prev = await A.NoteLock.openPayload(note, pass); }
            catch (err) { toast('Could not open the existing locked note: ' + ((err && err.message) || err), 'error', 5500); return; }
            plainAttrs = Object.assign({}, prev.attrs || {}, attrsPatch);
            const prevBody = String(prev.body || '').replace(/\s+$/, '');
            plainBody = (prevBody ? prevBody + '\n\n' : '') + section + '\n';
          } else {
            plainAttrs = Object.assign({}, note.attrs || {}, attrsPatch);
            const prevBody = String(note.body || '').replace(/\s+$/, '');
            plainBody = (prevBody ? prevBody + '\n\n' : '') + section + '\n';
          }
          const sealed = await A.NoteLock.sealPayload(plainAttrs, plainBody, pass, hint);
          note.attrs = sealed.attrs;
          note.body = sealed.body;
          note.type = 'phone';
          note.tags = A.vaultUtil.sanitizeTags((note.tags || []).concat(tags));
          V.scheduleSave(note);
          await V.flush();
        } else {
          const sealed = await A.NoteLock.sealPayload(attrsPatch, 'Phone number scanned with LeakedWiki.site.\n\n' + section + '\n', pass, hint);
          note = await V.createNote({
            title: d.e164, type: 'phone', tags: tags, attrs: sealed.attrs, body: sealed.body
          });
        }
        if (A.NoteLock.isUnlocked(note.id)) A.NoteLock.relock(note.id);
        lockedNow = true;
      } else if (!note) {
        note = await V.createNote({
          title: d.e164, type: 'phone', tags: tags, attrs: attrsPatch,
          body: 'Phone number scanned with LeakedWiki.site.\n\n' + section + '\n'
        });
      } else {
        note.attrs = Object.assign({}, note.attrs || {}, attrsPatch);
        note.tags = A.vaultUtil.sanitizeTags((note.tags || []).concat(tags));
        const prev = (note.body || '').replace(/\s+$/, '');
        note.body = prev + (prev ? '\n\n' : '') + section + '\n';
        V.scheduleSave(note);
        await V.flush();
      }
      A.app.refreshSidebar();
      A.app.openNote(note.id, { force: true });
      toast('Saved ' + (lockedNow ? '🔒 locked ' : '') + 'phone note ' + d.e164 + (mentions.length ? ' + ' + mentions.length + ' web mention' + (mentions.length === 1 ? '' : 's') : ''));
    } catch (err) {
      toast('Could not save phone note: ' + ((err && err.message) || err), 'error', 4500);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ---------------- tabs ---------------- */
  function setTab(name) {
    qa('[data-scan-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-scan-tab') === name));
    const h = q('#scan-tab-handle'), n = q('#scan-tab-name'), p = q('#scan-tab-phone');
    if (h) h.classList.toggle('hidden', name !== 'handle');
    if (n) n.classList.toggle('hidden', name !== 'name');
    if (p) p.classList.toggle('hidden', name !== 'phone');
  }

  /* ---------------- init ---------------- */
  Scan.init = function () {
    if (Scan.inited) return;
    Scan.inited = true;
    renderChips();
    initPhoneCountry();
    renderCards();
    updateSummary();

    const root = q('#view-scan');
    if (!root) return;

    root.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-scan-tab]');
      if (tab) { setTab(tab.getAttribute('data-scan-tab')); return; }

      const selBtn = e.target.closest('[data-scan-select]');
      if (selBtn) {
        if (Scan.state.running) return;
        const mode = selBtn.getAttribute('data-scan-select');
        if (mode === 'all') Scan.state.selected = new Set(PLATFORMS.map((p) => p.id));
        else Scan.state.selected = new Set();
        renderChips();
        return;
      }

      const chip = e.target.closest('[data-scan-platform]');
      if (chip) {
        if (Scan.state.running) return;
        const id = chip.getAttribute('data-scan-platform');
        if (Scan.state.selected.has(id)) Scan.state.selected.delete(id);
        else Scan.state.selected.add(id);
        renderChips();
        return;
      }

      if (e.target.closest('#scan-run')) { run(); return; }
      if (e.target.closest('#scan-stop')) { stop(); return; }
      if (e.target.closest('#scan-save')) { saveFound(); return; }
      if (e.target.closest('#scan-copy')) { copyLinks(); return; }
      if (e.target.closest('#name-generate')) { onGenerateName(); return; }
      if (e.target.closest('#phone-run')) { runPhone(); return; }
      if (e.target.closest('#phone-stop')) { stopPhone(); return; }
      if (e.target.closest('#phone-save')) { savePhone(); return; }
      if (e.target.closest('#phone-copy')) { copyPhoneLinks(); return; }

      const blockToggle = e.target.closest('#phone-block-toggle');
      if (blockToggle) {
        const wrap = q('#phone-block-wrap');
        if (wrap) {
          const hidden = wrap.classList.toggle('hidden');
          blockToggle.textContent = hidden ? '＋ Paste info block' : '− Hide info block';
          if (!hidden) { const ta = q('#phone-block'); if (ta) ta.focus(); }
        }
        return;
      }
      if (e.target.closest('#phone-block-parse')) { onParsePhoneBlock(); return; }
      const pbScan = e.target.closest('[data-pb-scan]');
      if (pbScan) {
        const num = pbScan.getAttribute('data-pb-scan');
        const inp = q('#phone-input');
        if (inp) inp.value = num;
        runPhone(num);
        return;
      }

      const copyBtn = e.target.closest('[data-cand-copy]');
      if (copyBtn) {
        U.copyText('@' + copyBtn.getAttribute('data-cand-copy')).then((ok) => toast(ok ? 'Copied handle' : 'Copy failed', ok ? 'info' : 'error'));
        return;
      }
      const scanBtn = e.target.closest('[data-cand-scan]');
      if (scanBtn) {
        const handle = scanBtn.getAttribute('data-cand-scan');
        setTab('handle');
        const input = q('#scan-handle');
        if (input) input.value = handle;
        run(handle);
      }
    });

    const handleInput = q('#scan-handle');
    if (handleInput) {
      handleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    }
    const nameInput = q('#name-input');
    if (nameInput) {
      nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onGenerateName(); } });
    }
    const phoneInput = q('#phone-input');
    if (phoneInput) {
      phoneInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runPhone(); } });
    }
    const lockCb = q('#phone-f-lock');
    if (lockCb) {
      lockCb.addEventListener('change', () => {
        const fields = q('#phone-lock-fields');
        if (fields) fields.classList.toggle('hidden', !lockCb.checked);
        if (lockCb.checked) { const p = q('#phone-f-pass'); if (p) p.focus(); }
      });
    }
    const blockTa = q('#phone-block');
    if (blockTa) {
      blockTa.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'Enter') { e.preventDefault(); onParsePhoneBlock(); }
      });
    }
  };

  Scan.onShow = function () {
    refreshMode();
    if (!Scan.inited) Scan.init();
  };

  A.Scan = Scan;
  A.SCAN_PLATFORMS = PLATFORMS;
  A.scanNameCandidates = generateCandidates;
  A.scanParsePhoneBlock = parsePhoneBlock;
})();
