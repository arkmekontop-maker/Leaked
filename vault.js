/* LeakedWiki.site — vault, note model, markdown front matter and storage adapters */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const U = A.util;
  const TYPES = A.osint.TYPES;
  const nowISO = U.nowISO;

  /* ---------------- front matter ---------------- */
  const RESERVED_SCALAR = /^(?:true|false|null|yes|no|on|off|~|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)$/i;

  function yamlScalar(value) {
    const s = String(value == null ? '' : value);
    if (/^[A-Za-z][A-Za-z0-9 _.\-+@()/]{0,180}$/.test(s) && !RESERVED_SCALAR.test(s)) return s;
    return JSON.stringify(s);
  }

  function parseScalar(raw) {
    const v = String(raw == null ? '' : raw).trim();
    if (!v) return '';
    if (v.startsWith('"')) {
      try { return String(JSON.parse(v)); } catch (e) { return v.replace(/^"|"$/g, '').replace(/\\"/g, '"'); }
    }
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
    return v;
  }

  function parseListValue(raw) {
    const v = String(raw == null ? '' : raw).trim();
    if (!v) return [];
    if (v.startsWith('[')) {
      try {
        const arr = JSON.parse(v);
        if (Array.isArray(arr)) return arr.map((x) => String(x).trim()).filter(Boolean);
      } catch (e) { /* fall back to CSV */ }
      return v.replace(/^\[|\]$/g, '').split(',').map(parseScalar).map((s) => s.trim()).filter(Boolean);
    }
    return v.split(',').map(parseScalar).map((s) => s.trim()).filter(Boolean);
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return isFinite(n) ? n : null;
  }

  function sanitizeTags(list) {
    const seen = new Set();
    const out = [];
    (list || []).forEach((t) => {
      const v = String(t || '').trim().replace(/^#/, '').replace(/\s+/g, '-');
      if (!v || seen.has(v.toLowerCase())) return;
      seen.add(v.toLowerCase());
      out.push(v);
    });
    return out;
  }

  function sanitizeAliases(list) {
    const seen = new Set();
    const out = [];
    (list || []).forEach((t) => {
      const v = String(t || '').trim();
      if (!v || seen.has(v.toLowerCase())) return;
      seen.add(v.toLowerCase());
      out.push(v);
    });
    return out;
  }

  function parseNote(raw, fallbackFile) {
    raw = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const fm = {};
    let body = raw;
    const m = raw.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
    if (m) {
      body = raw.slice(m[0].length);
      for (const line of m[1].split('\n')) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        fm[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
    }
    const attrs = {};
    for (const key of Object.keys(fm)) {
      if (!key.startsWith('attr.')) continue;
      const ak = key.slice(5).trim();
      if (!ak || ak.includes(':')) continue;
      const v = parseScalar(fm[key]);
      if (v !== '') attrs[ak] = Array.isArray(v) ? v.join(', ') : String(v);
    }
    const fileTitle = String(fallbackFile || '').replace(/\.md$/i, '');
    const title = parseScalar(fm.title || '') || fileTitle || 'Untitled';
    let type = String(fm.type || '').trim();
    if (!type) type = A.osint.guessType(title);
    if (!TYPES[type]) type = 'note';
    const note = {
      id: String(fm.id || '').trim() || U.uid('n_'),
      title,
      type,
      tags: sanitizeTags(parseListValue(fm.tags || '')),
      aliases: sanitizeAliases(parseListValue(fm.aliases || '')),
      attrs,
      lat: numOrNull(fm.lat),
      lng: numOrNull(fm.lng),
      body,
      created: fm.created || nowISO(),
      updated: fm.updated || fm.created || nowISO(),
      file: fallbackFile || ''
    };
    return note;
  }

  function serializeNote(note) {
    const lines = ['---'];
    lines.push('id: ' + yamlScalar(note.id));
    lines.push('title: ' + yamlScalar(note.title));
    lines.push('type: ' + yamlScalar(note.type || 'note'));
    lines.push('tags: ' + JSON.stringify(sanitizeTags(note.tags || [])));
    lines.push('aliases: ' + JSON.stringify(sanitizeAliases(note.aliases || [])));
    if (note.lat !== null && note.lat !== undefined && note.lat !== '' && isFinite(Number(note.lat))) lines.push('lat: ' + Number(note.lat));
    if (note.lng !== null && note.lng !== undefined && note.lng !== '' && isFinite(Number(note.lng))) lines.push('lng: ' + Number(note.lng));
    const attrs = note.attrs || {};
    for (const key of Object.keys(attrs)) {
      const cleanKey = A.osint.sanitizeAttrKey(key);
      if (!cleanKey || cleanKey !== key) continue;
      const val = attrs[key];
      if (val === null || val === undefined || String(val) === '') continue;
      lines.push('attr.' + cleanKey + ': ' + yamlScalar(String(val)));
    }
    lines.push('created: ' + yamlScalar(note.created || nowISO()));
    lines.push('updated: ' + yamlScalar(note.updated || nowISO()));
    lines.push('---');
    return lines.join('\n') + '\n' + String(note.body == null ? '' : note.body).replace(/\r\n?/g, '\n');
  }

  function safeFilename(title) {
    let name = String(title == null ? '' : title)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '');
    if (!name) name = 'Untitled';
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name.split('.')[0])) name = '_' + name;
    if (name.length > 80) name = name.slice(0, 80).trim();
    if (!name) name = 'Untitled';
    return name + '.md';
  }

  /* ---------------- link parsing ---------------- */
  function extractLinks(body) {
    const src = String(body == null ? '' : body);
    const out = [];
    const re = /\[\[([^\[\]\n]+?)\]\]/g;
    let m;
    while ((m = re.exec(src))) {
      let inner = m[1];
      let label = '';
      const pipe = inner.indexOf('|');
      let targetPart = inner;
      if (pipe !== -1) {
        targetPart = inner.slice(0, pipe);
        label = inner.slice(pipe + 1).trim();
      }
      const target = targetPart.split('#')[0].trim();
      if (!target) continue;
      out.push({ target, label, raw: m[0], index: m.index, end: m.index + m[0].length });
    }
    return out;
  }

  /* ---------------- adapters ---------------- */
  function makeLocalAdapter() {
    const KEY = 'leakedwiki:vault:v1';
    const LEGACY_KEY = 'osint-atlas:vault:v1'; // browser vault of the earlier OSINT Atlas build
    const parseStored = (key) => {
      try {
        const data = JSON.parse(localStorage.getItem(key) || 'null');
        return data && typeof data.files === 'object' && data.files ? data.files : null;
      } catch (e) { return null; }
    };
    const read = () => parseStored(KEY) || parseStored(LEGACY_KEY) || {};
    const write = (files) => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ app: 'leakedwiki', site: 'leakedwiki.site', version: 1, files }));
      } catch (e) {
        throw new Error('Browser storage is full or blocked. Export a backup, then free up some space.');
      }
    };
    return {
      mode: 'local',
      async loadAll() { const files = read(); return Object.keys(files).map((name) => ({ name, content: files[name] })); },
      async save(name, content) { const files = read(); files[name] = content; write(files); },
      async remove(name) { const files = read(); delete files[name]; write(files); },
      async rename(from, to) {
        const files = read();
        if (!Object.prototype.hasOwnProperty.call(files, from)) throw new Error('Note file not found');
        const content = files[from];
        delete files[from];
        files[to] = content;
        write(files);
      }
    };
  }

  function makeDiskAdapter() {
    async function req(method, url, body) {
      let res;
      const payload = body ? JSON.stringify(body) : undefined;
      // keepalive lets a pending autosave finish even if the tab is closed right away
      const keepalive = method === 'POST' && !!payload && payload.length < 60000;
      try {
        res = await fetch(url, {
          method,
          cache: 'no-store',
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: payload,
          keepalive
        });
      } catch (e) {
        throw new Error('Cannot reach the local vault server — is server.py still running?');
      }
      let data = null;
      try { data = await res.json(); } catch (e) { /* ignore */ }
      if (!res.ok) throw new Error((data && data.error) || ('Server error ' + res.status));
      return data;
    }
    return {
      mode: 'disk',
      async loadAll() { const d = await req('GET', '/api/notes'); return (d && d.files) || []; },
      async save(name, content) { await req('POST', '/api/notes', { name, content }); },
      async remove(name) { await req('DELETE', '/api/notes?name=' + encodeURIComponent(name)); },
      async rename(from, to) { await req('POST', '/api/rename', { from, to }); }
    };
  }

  /* ---------------- vault ---------------- */
  const Vault = {
    notes: [],
    adapter: null,
    mode: 'local',
    onStatus: null,
    onChange: null,
    _byId: new Map(),
    _byTitle: new Map(),
    _byAlias: new Map(),
    _pending: new Map(),
    _timer: null,
    _flushing: null,
    _flushQueued: false,

    async init() {
      let adapter = null;
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        if (res.ok) {
          const info = await res.json();
          if (info && info.ok && info.app === 'leakedwiki') adapter = makeDiskAdapter();
        }
      } catch (e) { /* not served by server.py → browser vault */ }
      if (!adapter) adapter = makeLocalAdapter();
      this.adapter = adapter;
      this.mode = adapter.mode;
      const files = await adapter.loadAll();
      const notes = [];
      const ids = new Set();
      const titles = new Set();
      for (const entry of files) {
        if (!entry || typeof entry.name !== 'string' || !/\.md$/i.test(entry.name)) continue;
        const note = parseNote(entry.content, entry.name);
        note.file = entry.name;
        if (!note.id || ids.has(note.id)) note.id = U.uid('n_');
        ids.add(note.id);
        let title = note.title || entry.name.replace(/\.md$/i, '');
        if (titles.has(title.toLowerCase())) {
          let n = 2;
          let cand;
          do { cand = title + ' (' + n + ')'; n++; } while (titles.has(cand.toLowerCase()));
          title = cand;
          note.title = title;
        }
        titles.add(title.toLowerCase());
        notes.push(note);
      }
      notes.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
      this.notes = notes;
      this._reindex();
      return this;
    },

    _reindex() {
      this._byId = new Map();
      this._byTitle = new Map();
      this._byAlias = new Map();
      for (const note of this.notes) {
        this._byId.set(note.id, note);
        this._byTitle.set(note.title.trim().toLowerCase(), note);
      }
      for (const note of this.notes) {
        for (const alias of note.aliases || []) {
          const key = alias.trim().toLowerCase();
          if (key && !this._byAlias.has(key)) this._byAlias.set(key, note);
        }
      }
    },

    _emitChange(kind, detail) {
      if (typeof this.onChange === 'function') {
        try { this.onChange(kind, detail || {}); } catch (e) { console.error(e); }
      }
    },

    _setStatus(status, err) {
      if (typeof this.onStatus === 'function') {
        try { this.onStatus(status, err); } catch (e) { console.error(e); }
      }
    },

    byId(id) { return this._byId.get(id) || null; },
    byTitle(title) { return this._byTitle.get(String(title || '').trim().toLowerCase()) || null; },
    resolve(title) {
      const key = String(title || '').trim().toLowerCase();
      return this._byTitle.get(key) || this._byAlias.get(key) || null;
    },

    outgoing(note) {
      return extractLinks(note.body).map((l) => Object.assign({}, l, { note: this.resolve(l.target) }));
    },

    backlinks(noteId) {
      const out = [];
      for (const other of this.notes) {
        const links = extractLinks(other.body);
        for (const l of links) {
          const target = this.resolve(l.target);
          if (!target || target.id !== noteId) continue;
          const before = other.body.slice(Math.max(0, l.index - 60), l.index).replace(/\s+/g, ' ');
          const after = other.body.slice(l.end, l.end + 60).replace(/\s+/g, ' ');
          const context = (l.index > 60 ? '…' : '') + before + l.raw + after + (l.end + 60 < other.body.length ? '…' : '');
          out.push({ from: other, raw: l.raw, label: l.label, context });
        }
      }
      return out;
    },

    graphData() {
      const edges = [];
      for (const note of this.notes) {
        for (const link of extractLinks(note.body)) {
          const target = this.resolve(link.target);
          edges.push({
            source: note.id,
            target: target ? target.id : 'u:' + link.target.toLowerCase(),
            targetTitle: target ? target.title : link.target,
            label: link.label || '',
            unresolved: !target
          });
        }
      }
      return { notes: this.notes, edges };
    },

    stats() {
      let links = 0, unresolved = 0, geo = 0;
      for (const note of this.notes) {
        if (note.lat !== null && note.lng !== null && isFinite(note.lat) && isFinite(note.lng)) geo++;
        for (const link of extractLinks(note.body)) {
          links++;
          if (!this.resolve(link.target)) unresolved++;
        }
      }
      const tags = new Set();
      for (const n of this.notes) for (const t of n.tags) tags.add(t.toLowerCase());
      return { notes: this.notes.length, links, unresolved, geo, tags: tags.size };
    },

    allTags() {
      const map = new Map();
      for (const n of this.notes) {
        for (const t of n.tags) {
          const key = t.toLowerCase();
          if (!map.has(key)) map.set(key, { name: t, count: 0 });
          map.get(key).count++;
        }
      }
      return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    },

    _uniqueFile(title, ignoreFile) {
      const base = safeFilename(title);
      const taken = new Set();
      for (const n of this.notes) {
        if (!n.file) continue;
        if (ignoreFile && n.file.toLowerCase() === ignoreFile.toLowerCase()) continue;
        taken.add(n.file.toLowerCase());
      }
      if (!taken.has(base.toLowerCase())) return base;
      const stem = base.replace(/\.md$/i, '');
      let i = 2;
      let cand;
      do { cand = stem + ' (' + i + ').md'; i++; } while (taken.has(cand.toLowerCase()));
      return cand;
    },

    async createNote(input) {
      input = input || {};
      const title = String(input.title == null ? '' : input.title).trim();
      if (!title) throw new Error('A title is required.');
      if (this.byTitle(title)) throw new Error('A note titled "' + title + '" already exists.');
      let type = String(input.type || '').trim();
      if (!TYPES[type]) type = A.osint.guessType(title);
      const now = nowISO();
      const note = {
        id: U.uid('n_'),
        title,
        type,
        tags: sanitizeTags(input.tags || []),
        aliases: sanitizeAliases(input.aliases || []),
        attrs: {},
        lat: numOrNull(input.lat),
        lng: numOrNull(input.lng),
        body: String(input.body == null ? '' : input.body).replace(/\r\n?/g, '\n'),
        created: now,
        updated: now,
        file: this._uniqueFile(title)
      };
      const attrs = input.attrs || {};
      for (const k of Object.keys(attrs)) {
        const key = A.osint.sanitizeAttrKey(k);
        if (!key) continue;
        const v = attrs[k];
        if (v === null || v === undefined || String(v) === '') continue;
        note.attrs[key] = String(v);
      }
      await this.adapter.save(note.file, serializeNote(note));
      this.notes.unshift(note);
      this._reindex();
      this._emitChange('create', { note });
      return note;
    },

    scheduleSave(note) {
      if (!note || !this._byId.has(note.id)) return;
      note.updated = nowISO();
      this._pending.set(note.id, note);
      this._setStatus('saving');
      clearTimeout(this._timer);
      this._timer = setTimeout(() => { this.flush(); }, 420);
    },

    async flush() {
      clearTimeout(this._timer);
      this._timer = null;
      if (this._flushing) { this._flushQueued = true; return this._flushing; }
      if (!this._pending.size) return;
      const run = (async () => {
        let failed = false;
        while (this._pending.size && !failed) {
          const first = this._pending.values().next().value;
          this._pending.delete(first.id);
          if (!this._byId.has(first.id)) continue;
          try {
            await this.adapter.save(first.file, serializeNote(first));
          } catch (err) {
            this._pending.set(first.id, first);
            failed = true;
            this._setStatus('error', err);
          }
        }
        if (!failed && !this._pending.size) this._setStatus('saved');
      })();
      this._flushing = run;
      await run;
      this._flushing = null;
      if (this._flushQueued) {
        this._flushQueued = false;
        if (this._pending.size) await this.flush();
      }
    },

    async saveNow(note) {
      if (!note) return;
      note.updated = nowISO();
      this._pending.set(note.id, note);
      this._setStatus('saving');
      await this.flush();
    },

    async renameNote(note, rawNewTitle) {
      if (!note) throw new Error('Note not found.');
      const newTitle = String(rawNewTitle == null ? '' : rawNewTitle).trim();
      if (!newTitle) throw new Error('Title cannot be empty.');
      const oldTitle = note.title;
      if (newTitle === oldTitle) return false;
      const existing = this.byTitle(newTitle);
      if (existing && existing.id !== note.id) throw new Error('Another note is already titled "' + newTitle + '".');
      await this.flush();

      // Compute link updates without mutating anything yet
      const re = new RegExp('\\[\\[\\s*' + U.escapeRegExp(oldTitle) + '\\s*(?=[\\]|#])', 'gi');
      const updates = [];
      for (const n of this.notes) {
        const nb = String(n.body || '').replace(re, () => '[[' + newTitle);
        if (nb !== n.body) updates.push({ note: n, body: nb });
      }

      const oldFile = note.file;
      const newFile = this._uniqueFile(newTitle, oldFile);
      if (newFile !== oldFile) {
        await this.adapter.rename(oldFile, newFile);
        note.file = newFile;
      }
      const now = nowISO();
      note.title = newTitle;
      note.updated = now;
      for (const u of updates) {
        u.note.body = u.body;
        if (u.note.id !== note.id) u.note.updated = now;
      }
      try {
        for (const u of updates) {
          if (u.note.id === note.id) continue;
          await this.adapter.save(u.note.file, serializeNote(u.note));
        }
        await this.adapter.save(note.file, serializeNote(note));
      } catch (err) {
        for (const u of updates) this._pending.set(u.note.id, u.note);
        this._pending.set(note.id, note);
        this._setStatus('error', err);
        this._reindex();
        this._emitChange('rename', { note, oldTitle });
        throw err;
      }
      this._reindex();
      this._setStatus('saved');
      this._emitChange('rename', { note, oldTitle });
      return true;
    },

    async deleteNote(id) {
      const note = this._byId.get(id);
      if (!note) throw new Error('Note not found.');
      await this.flush();
      await this.adapter.remove(note.file);
      this._pending.delete(id);
      this.notes = this.notes.filter((n) => n.id !== id);
      this._reindex();
      this._setStatus('saved');
      this._emitChange('delete', { note });
    },

    async importFiles(files) {
      if (!Array.isArray(files)) throw new Error('Invalid import: missing "files" array.');
      let added = 0, skipped = 0;
      const created = [];
      for (const entry of files) {
        if (!entry || typeof entry.content !== 'string') { skipped++; continue; }
        const name = typeof entry.name === 'string' ? entry.name : 'import.md';
        const parsed = parseNote(entry.content, name);
        if (!parsed.title || this.byTitle(parsed.title)) { skipped++; continue; }
        if (this._byId.has(parsed.id)) parsed.id = U.uid('n_');
        parsed.tags = sanitizeTags(parsed.tags);
        parsed.aliases = sanitizeAliases(parsed.aliases);
        if (!TYPES[parsed.type]) parsed.type = 'note';
        parsed.file = this._uniqueFile(parsed.title);
        try {
          await this.adapter.save(parsed.file, serializeNote(parsed));
        } catch (err) {
          this._setStatus('error', err);
          throw err;
        }
        this.notes.unshift(parsed);
        this._reindex();
        created.push(parsed);
        added++;
      }
      if (added) {
        this._setStatus('saved');
        this._emitChange('bulk', { added });
      }
      return { added, skipped, notes: created };
    },

    exportData() {
      // Make sure pending edits are serialized from in-memory state (no need to wait for disk).
      return {
        app: 'leakedwiki',
        site: 'leakedwiki.site',
        version: 1,
        exportedAt: nowISO(),
        notes: this.notes.length,
        files: this.notes.map((n) => ({ name: n.file, content: serializeNote(n) }))
      };
    }
  };

  A.vaultUtil = { parseNote, serializeNote, extractLinks, safeFilename, parseListValue, yamlScalar, sanitizeTags, sanitizeAliases };
  A.Vault = Vault;
})();
