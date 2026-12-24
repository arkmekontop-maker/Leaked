/* LeakedWiki.site — application shell, views, modals, command palette, dashboard */
(function () {
  'use strict';
  const A = window.Atlas;
  const V = A.Vault;
  const U = A.util;
  const esc = U.esc;
  const q = (sel, root) => (root || document).querySelector(sel);
  const qa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    activeId: null,
    view: 'note',
    filterType: 'all',
    search: '',
    sidebarOpen: true,
    contextOpen: true,
    serverInfo: null
  };

  let graph = null;
  let map = null;

  const ROADMAP = [
    { version: 'v1.0', name: 'Atlas Core', state: 'done', items: [
      'Markdown vault, typed entities, attributes, tags, aliases',
      'Wiki links, backlinks, unresolved-link handling',
      'Force-directed graph + offline world map',
      'OSINT pivots, indicator extraction, demo case',
      'Command palette, JSON backup, local disk server'
    ] },
    { version: 'v1.1', name: 'Dark Scan', state: 'done', items: [
      'LeakedWiki.site brand + black/red terminal theme',
      'Live nickname scanner across 15 public platforms',
      'Phone scanner: offline number intel + public web mentions',
      'Info-block parser · web lookup toggle · multi-number scan',
      'Per-note password lock (AES-256-GCM + PBKDF2)',
      'Name → candidate handle generator + search pivots',
      'One-click save of found profiles as linked vault notes',
      'Local-server probing only, fixed platform allow-list'
    ] },
    { version: 'v1.2', name: 'Fieldwork', state: 'next', items: [
      'Timeline view and per-case filter',
      'CSV / chat-export / browser-history import',
      'Report builder (Markdown + HTML export)',
      'Full-text body search, saved views',
      'Note history and automatic snapshots'
    ] },
    { version: 'v1.3', name: 'Connected', state: 'planned', items: [
      'Identity merge and duplicate detection',
      'Evidence hashing (SHA-256) and attachments',
      'Batch multi-handle scans and scan history',
      'Geotime playback and relationship matrix',
      'Themes and EN/DE interface'
    ] },
    { version: 'v2.0', name: 'Atlas', state: 'vision', items: [
      'Encrypted vaults (passphrase + AES-GCM)',
      'Plugin API and user scripts',
      'Desktop wrapper (Tauri) and PWA install',
      'On-device entity extraction (optional local model)',
      'Audit log and chain of custody'
    ] }
  ];

  /* ================= helpers ================= */
  function sortedNotes() {
    return V.notes.slice().sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')) || a.title.localeCompare(b.title));
  }

  function toast(msg, kind, ms) {
    const host = q('#toasts');
    if (!host) return;
    while (host.children.length >= 5) host.removeChild(host.firstChild);
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || 'info');
    el.textContent = msg;
    host.appendChild(el);
    const life = ms || (kind === 'error' ? 4400 : 2600);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, life);
  }

  function openModal(html, onMount) {
    const root = q('#modal-root');
    root.innerHTML = '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">' + html + '</div></div>';
    root.classList.remove('hidden');
    const modal = root.querySelector('.modal');
    const backdrop = root.querySelector('.modal-backdrop');
    requestAnimationFrame(() => modal.classList.add('show'));
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop && !modal.dataset.locked) closeModal();
    });
    modal.addEventListener('click', (e) => {
      if (e.target.closest('.modal-x') || e.target.closest('.modal-cancel')) { e.preventDefault(); closeModal(); }
    });
    if (onMount) onMount(modal);
    const auto = modal.querySelector('.autofocus');
    if (auto) setTimeout(() => { try { auto.focus(); if (auto.select && auto.dataset.select !== 'false') auto.select(); } catch (err) { /* ignore */ } }, 30);
    return modal;
  }

  function closeModal() {
    const root = q('#modal-root');
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  function modalOpen() {
    const root = q('#modal-root');
    return root && !root.classList.contains('hidden');
  }

  /* ================= layout ================= */
  function applyLayout() {
    const app = q('#app');
    app.classList.toggle('sidebar-open', state.sidebarOpen);
    app.classList.toggle('context-open', state.contextOpen);
  }
  function toggleSidebar() { state.sidebarOpen = !state.sidebarOpen; applyLayout(); }
  function toggleContext() { state.contextOpen = !state.contextOpen; applyLayout(); }

  function updateModePill() {
    const pill = q('#mode-pill');
    if (!pill) return;
    if (V.mode === 'disk') {
      pill.textContent = '● Disk vault';
      pill.className = 'pill disk';
      pill.title = 'Markdown files in: ' + ((state.serverInfo && state.serverInfo.vault) || 'vault folder');
    } else {
      pill.textContent = '● Browser vault';
      pill.className = 'pill local';
      pill.title = 'Notes are stored in browser localStorage. Run server.py to keep Markdown files on disk.';
    }
  }

  /* ================= sidebar ================= */
  function refreshSidebar() {
    const notes = V.notes;
    const counts = new Map();
    for (const n of notes) counts.set(n.type, (counts.get(n.type) || 0) + 1);
    if (state.filterType !== 'all' && !counts.get(state.filterType)) state.filterType = 'all';

    let chips = '<button type="button" class="chip' + (state.filterType === 'all' ? ' active' : '') + '" data-type="all">All <b>' + notes.length + '</b></button>';
    for (const key of Object.keys(A.osint.TYPES)) {
      if (!counts.get(key)) continue;
      const meta = A.osint.TYPES[key];
      chips += '<button type="button" class="chip' + (state.filterType === key ? ' active' : '') + '" data-type="' + key + '" title="' + esc(meta.label) + '">' +
        '<span class="dot" style="background:' + meta.color + '"></span>' + esc(meta.label) + ' <b>' + counts.get(key) + '</b></button>';
    }
    q('#side-types').innerHTML = chips;

    const search = state.search.trim().toLowerCase();
    const filtered = sortedNotes().filter((n) => {
      if (state.filterType !== 'all' && n.type !== state.filterType) return false;
      if (!search) return true;
      const hay = [n.title].concat(n.aliases || [], n.tags || [], Object.values(n.attrs || {})).join(' ').toLowerCase();
      return hay.includes(search);
    });

    const listEl = q('#side-list');
    if (!notes.length) {
      listEl.innerHTML = '<div class="side-empty"><div class="se-icon">◈</div><b>Your vault is empty</b><span>Create a note or load the fictional demo case to see how it works.</span><button class="btn small primary" id="side-demo" type="button">🎬 Load demo case</button></div>';
      const demoBtn = q('#side-demo');
      if (demoBtn) demoBtn.addEventListener('click', loadDemo);
    } else if (!filtered.length) {
      listEl.innerHTML = '<div class="side-empty"><b>No matches</b><span>Try another search or clear the type filter.</span></div>';
    } else {
      listEl.innerHTML = filtered.map((n) => {
        const meta = A.osint.typeMeta(n.type);
        const active = n.id === state.activeId ? ' active' : '';
        const tags = (n.tags || []).slice(0, 2).map((t) => '#' + esc(t)).join(' ');
        return '<button type="button" class="note-row' + active + '" data-id="' + esc(n.id) + '" title="' + esc(n.title) + '">' +
          '<span class="nr-icon" style="border-color:' + meta.color + '">' + meta.icon + '</span>' +
          '<span class="nr-main"><span class="nr-title">' + esc(n.title) + '</span>' +
          '<span class="nr-sub">' + esc(meta.label) + (tags ? ' · ' + tags : '') + '</span></span></button>';
      }).join('');
    }
    q('#side-count').textContent = filtered.length === notes.length
      ? (notes.length + ' note' + (notes.length === 1 ? '' : 's'))
      : (filtered.length + ' of ' + notes.length + ' notes');
  }

  /* ================= views ================= */
  function ensureGraph() {
    if (!graph) {
      graph = new A.GraphView(q('#graph-root'), {
        onOpen: (id) => openNote(id),
        onCreateUnresolved: (title) => openCreateModal({ title, type: A.osint.guessType(title) })
      });
    }
    graph.setActive(state.activeId);
    graph.setData(V.graphData());
    graph._resize();
  }

  function ensureMap() {
    if (!map) {
      map = new A.MapView(q('#map-root'), {
        onOpen: (id) => openNote(id),
        onCreateLocation: (lat, lng) => createLocationAt(lat, lng)
      });
    }
    map.setData(V.notes);
    map._resize();
  }

  function setView(view) {
    if (!['note', 'graph', 'map', 'scan', 'dashboard'].includes(view)) view = 'note';
    if (view === state.view) {
      if (view === 'dashboard') renderDashboard();
      else if (view === 'scan' && A.Scan) A.Scan.onShow();
      else if (view === 'note' && !V.byId(state.activeId)) { state.activeId = null; A.Editor.renderEmpty(); }
      return;
    }
    if (state.view === 'note') V.flush();
    state.view = view;
    q('#app').setAttribute('data-view', view);
    qa('#view-tabs .tab').forEach((b) => b.classList.toggle('active', b.getAttribute('data-view') === view));
    qa('.view').forEach((sec) => sec.classList.toggle('active', sec.id === 'view-' + view));
    q('#btn-context').classList.toggle('hidden', view !== 'note');

    if (view === 'graph') ensureGraph();
    else if (view === 'map') ensureMap();
    else if (view === 'scan') { if (A.Scan) A.Scan.onShow(); }
    else if (view === 'dashboard') renderDashboard();
    else if (view === 'note') {
      const note = V.byId(state.activeId);
      if (note) { /* editor DOM persists from the last open note */ }
      else { state.activeId = null; A.Editor.renderEmpty(); }
    }
  }

  function openNote(id, opts) {
    opts = opts || {};
    const note = V.byId(id);
    if (!note) return;
    const same = state.activeId === id && state.view === 'note' && A.Editor.current() === note && !opts.force;
    if (same) return;
    V.flush();
    state.activeId = id;
    if (state.view !== 'note') setView('note');
    A.Editor.open(note);
    refreshSidebar();
    if (graph) graph.setActive(id);
  }

  function onVaultChange(kind, detail) {
    if (kind === 'delete' && detail && detail.note && state.activeId === detail.note.id) {
      state.activeId = null;
      if (state.view === 'note') A.Editor.renderEmpty();
      if (graph) graph.setActive(null);
    }
    refreshSidebar();
    if (state.view === 'graph' && graph) {
      graph.setActive(state.activeId);
      graph.setData(V.graphData());
    } else if (state.view === 'map' && map) {
      map.setData(V.notes);
    } else if (state.view === 'dashboard') {
      renderDashboard();
    } else if (state.view === 'note' && state.activeId) {
      const n = V.byId(state.activeId);
      if (n) A.Editor.renderContext(n);
    }
  }

  /* ================= create / delete modals ================= */
  function openCreateModal(opts) {
    opts = opts || {};
    const initialTitle = opts.title || '';
    const initialType = opts.type || (initialTitle ? A.osint.guessType(initialTitle) : 'note');
    let typeTouched = !!opts.type;
    return openModal(
      '<div class="modal-head"><h3>＋ New entity</h3><button class="icon-btn modal-x" type="button" title="Close">×</button></div>' +
      '<form id="create-form" class="modal-body" autocomplete="off">' +
        '<label class="field"><span class="field-label">Title / indicator</span><input id="nc-title" class="input autofocus" placeholder="e.g. +1 202 555 0147, name@example.com, Harbor Warehouse" value="' + esc(initialTitle) + '" spellcheck="false"></label>' +
        '<div class="form-row">' +
          '<label class="field"><span class="field-label">Type</span><select id="nc-type" class="input">' + A.osint.typeOptionsHtml(initialType) + '</select></label>' +
          '<label class="field"><span class="field-label">Tags</span><input id="nc-tags" class="input" placeholder="case/demo, priority" value="' + esc((opts.tags || []).join(', ')) + '"></label>' +
        '</div>' +
        '<div class="form-error hidden" id="nc-error"></div>' +
        '<div class="form-hint">Link this note from any other note with <code>[[Title]]</code>. The type controls its icon, color, attribute suggestions and OSINT pivots.</div>' +
        '<div class="modal-foot"><button type="button" class="btn modal-cancel">Cancel</button><button type="submit" class="btn primary">Create note</button></div>' +
      '</form>',
      (m) => {
        const titleIn = m.querySelector('#nc-title');
        const typeSel = m.querySelector('#nc-type');
        const tagsIn = m.querySelector('#nc-tags');
        const errEl = m.querySelector('#nc-error');
        const showErr = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };
        titleIn.addEventListener('input', () => {
          if (!typeTouched) {
            const g = A.osint.guessType(titleIn.value.trim());
            typeSel.value = g;
          }
          errEl.classList.add('hidden');
        });
        typeSel.addEventListener('change', () => { typeTouched = true; });
        m.querySelector('#create-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const title = titleIn.value.trim();
          if (!title) { showErr('Enter a title or indicator.'); titleIn.focus(); return; }
          const submit = m.querySelector('button[type="submit"]');
          submit.disabled = true;
          try {
            const note = await V.createNote({ title, type: typeSel.value, tags: U.parseList(tagsIn.value), body: '' });
            closeModal();
            openNote(note.id);
            toast('Created "' + U.clip(note.title, 36) + '"');
          } catch (err) {
            submit.disabled = false;
            showErr((err && err.message) || 'Could not create note');
            titleIn.focus();
          }
        });
      }
    );
  }

  function confirmModal(opts) {
    openModal(
      '<div class="modal-head"><h3>' + esc(opts.title || 'Confirm') + '</h3><button class="icon-btn modal-x" type="button">×</button></div>' +
      '<div class="modal-body"><p class="confirm-msg">' + (opts.message || '') + '</p>' +
      '<div class="modal-foot"><button type="button" class="btn modal-cancel">Cancel</button>' +
      '<button type="button" class="btn ' + (opts.danger ? 'danger-solid' : 'primary') + '" id="confirm-ok">' + esc(opts.confirmLabel || 'Confirm') + '</button></div></div>',
      (m) => {
        const okBtn = m.querySelector('#confirm-ok');
        okBtn.addEventListener('click', async () => {
          okBtn.disabled = true;
          try { await opts.onConfirm(); closeModal(); }
          catch (err) { okBtn.disabled = false; toast((err && err.message) || 'Action failed', 'error', 4500); }
        });
      }
    );
  }

  function requestDelete(note) {
    confirmModal({
      title: 'Delete "' + U.clip(note.title, 42) + '"?',
      message: (V.mode === 'disk'
        ? 'The Markdown file is moved to <code>vault/.trash/</code> on disk.'
        : 'The note is removed from browser storage.') + ' Links to it in other notes become unresolved.',
      confirmLabel: 'Delete note',
      danger: true,
      onConfirm: async () => {
        const wasActive = state.activeId === note.id;
        await V.deleteNote(note.id);
        if (wasActive) {
          state.activeId = null;
          const next = sortedNotes()[0];
          if (next) openNote(next.id);
          else { A.Editor.renderEmpty(); refreshSidebar(); }
        }
        toast('Note deleted');
      }
    });
  }

  /* ================= extract indicators ================= */
  function findExistingIndicator(value, type) {
    const direct = V.byTitle(value);
    if (direct) return direct;
    if (type === 'phone') {
      const digits = A.osint.normalizePhone(value).digits;
      if (digits) {
        const hit = V.notes.find((n) => n.type === 'phone' && A.osint.normalizePhone(n.title).digits === digits);
        if (hit) return hit;
      }
    }
    return null;
  }

  function openExtractModal(note) {
    const noteId = note ? note.id : null;
    let items = [];
    let detected = false;

    openModal(
      '<div class="modal-head"><h3>⚡ Extract indicators</h3><button class="icon-btn modal-x" type="button">×</button></div>' +
      '<div class="modal-body">' +
        '<p class="form-hint">' + (note
          ? 'Scans this note’s text. Selected indicators become new notes (or link to existing ones) and are linked into <b>' + esc(U.clip(note.title, 44)) + '</b>.'
          : 'Paste raw text — chat log, email header, WHOIS output… Selected indicators become new or linked notes in a new capture note.') + '</p>' +
        '<textarea id="ex-text" class="input ex-text" spellcheck="false" placeholder="Paste text here…">' + (note ? esc(note.body || '') : '') + '</textarea>' +
        '<div class="ex-actions"><button type="button" class="btn" id="ex-scan">Scan text</button><span class="hint" id="ex-count"></span></div>' +
        '<div id="ex-results" class="ex-results"></div>' +
        '<div class="modal-foot"><button type="button" class="btn modal-cancel">Cancel</button><button type="button" class="btn primary" id="ex-apply" disabled>Create &amp; link selected</button></div>' +
      '</div>',
      (m) => {
        const textEl = m.querySelector('#ex-text');
        const resultsEl = m.querySelector('#ex-results');
        const countEl = m.querySelector('#ex-count');
        const applyBtn = m.querySelector('#ex-apply');

        const updateApply = () => {
          const sel = items.filter((i) => i.checked);
          applyBtn.disabled = sel.length === 0;
          applyBtn.textContent = sel.length ? 'Create & link selected (' + sel.length + ')' : 'Create & link selected';
        };

        const renderResults = () => {
          if (!detected) return;
          if (!items.length) {
            resultsEl.innerHTML = '<div class="ex-empty">No indicators found. Try pasting more text, or add entities manually.</div>';
            countEl.textContent = '';
            applyBtn.disabled = true;
            applyBtn.textContent = 'Create & link selected';
            return;
          }
          const fresh = items.filter((i) => !i.existing).length;
          countEl.textContent = items.length + ' indicator' + (items.length === 1 ? '' : 's') + ' · ' + fresh + ' new · ' + (items.length - fresh) + ' already in vault';
          resultsEl.innerHTML = items.map((it, i) => {
            const meta = A.osint.typeMeta(it.type);
            return '<label class="ex-row"><input type="checkbox" data-i="' + i + '"' + (it.checked ? ' checked' : '') + '>' +
              '<span class="ci-ic" style="border-color:' + meta.color + '">' + meta.icon + '</span>' +
              '<span class="ex-val" title="' + esc(it.value) + '">' + esc(it.value) + '</span>' +
              '<span class="ex-type">' + esc(meta.label) + '</span>' +
              (it.existing ? '<span class="ex-flag">in vault → link</span>' : '<span class="ex-flag new">new</span>') +
              '</label>';
          }).join('');
          updateApply();
        };

        const scan = () => {
          const found = A.osint.detectIndicators(textEl.value || '').slice(0, 80);
          items = found.map((f) => ({ type: f.type, value: f.value.trim(), existing: findExistingIndicator(f.value.trim(), f.type), checked: true }));
          detected = true;
          renderResults();
        };

        resultsEl.addEventListener('change', (e) => {
          const cb = e.target.closest('input[type="checkbox"][data-i]');
          if (!cb) return;
          const it = items[Number(cb.getAttribute('data-i'))];
          if (it) it.checked = cb.checked;
          updateApply();
        });
        m.querySelector('#ex-scan').addEventListener('click', scan);
        textEl.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'Enter') { e.preventDefault(); scan(); }
        });

        applyBtn.addEventListener('click', async () => {
          const selected = items.filter((i) => i.checked);
          if (!selected.length) return;
          applyBtn.disabled = true;
          applyBtn.textContent = 'Working…';
          try {
            const sourceNote = noteId ? V.byId(noteId) : null;
            const caseTags = [];
            if (sourceNote) {
              const c = sourceNote.tags.find((t) => t.toLowerCase().startsWith('case/'));
              if (c) caseTags.push(c);
            }
            let target = sourceNote;
            if (!target) {
              const now = new Date();
              const pad = (n) => String(n).padStart(2, '0');
              const stamp = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
              let title = 'Capture ' + stamp;
              let n = 2;
              while (V.byTitle(title)) title = 'Capture ' + stamp + ' (' + (n++) + ')';
              target = await V.createNote({ title, type: 'note', tags: caseTags, body: '' });
            }

            const linkedIds = new Set();
            for (const l of V.outgoing(target)) if (l.note) linkedIds.add(l.note.id);

            const lines = [];
            let createdCount = 0;
            for (const it of selected) {
              let entity = findExistingIndicator(it.value, it.type);
              if (!entity) {
                try {
                  const body = 'Extracted from [[' + target.title + ']] on ' + U.fmtDate(U.nowISO()) + '.';
                  entity = await V.createNote({ title: it.value, type: it.type, tags: caseTags, body });
                  createdCount++;
                } catch (err) {
                  entity = V.byTitle(it.value);
                  if (!entity) { console.warn(err); continue; }
                }
              }
              if (!linkedIds.has(entity.id)) {
                lines.push('- [[' + entity.title + ']]');
                linkedIds.add(entity.id);
              }
            }

            const linkedCount = lines.length;
            if (linkedCount) {
              const heading = '## Extracted indicators (' + U.fmtDate(U.nowISO()) + ')';
              const existing = (target.body || '').replace(/\s+$/, '');
              target.body = existing + (existing ? '\n\n' : '') + heading + '\n' + lines.join('\n') + '\n';
              V.scheduleSave(target);
              await V.flush();
            }
            closeModal();
            if (createdCount + linkedCount === 0) toast('Nothing new — all selected indicators were already linked');
            else toast('Created ' + createdCount + ' note' + (createdCount === 1 ? '' : 's') + ', linked ' + linkedCount + ' indicator' + (linkedCount === 1 ? '' : 's'));
            openNote(target.id, { force: true });
          } catch (err) {
            applyBtn.disabled = false;
            applyBtn.textContent = 'Create & link selected';
            toast('Extraction failed: ' + ((err && err.message) || 'unknown error'), 'error', 4800);
          }
        });

        if (note && (note.body || '').trim()) scan();
        else setTimeout(() => { try { textEl.focus(); } catch (err) { /* ignore */ } }, 40);
      }
    );
  }

  /* ================= palette ================= */
  function paletteCommands() {
    const cmds = [
      { icon: '🎯', label: 'Open nickname / name scanner', hint: 'Scan', run: () => setView('scan') },
      { icon: '＋', label: 'New entity…', hint: 'Create', run: () => openCreateModal() },
      { icon: '⚡', label: 'Extract indicators from text…', hint: 'Scan', run: () => openExtractModal(null) },
      { icon: '🎬', label: 'Load demo case', hint: 'Fictional sample', run: loadDemo },
      { icon: '🕸️', label: 'Go to Graph', hint: 'View', run: () => setView('graph') },
      { icon: '🗺️', label: 'Go to Map', hint: 'View', run: () => setView('map') },
      { icon: '🏠', label: 'Go to Dashboard', hint: 'View', run: () => setView('dashboard') },
      { icon: '🗂️', label: 'Go to Note editor', hint: 'View', run: () => setView('note') },
      { icon: '⤓', label: 'Export vault backup (JSON)', hint: 'Backup', run: exportVault },
      { icon: '⤒', label: 'Import vault backup…', hint: 'Restore', run: importVault },
      { icon: '🖼️', label: 'Save graph as PNG', hint: 'Export', run: () => { setView('graph'); requestAnimationFrame(() => { if (graph) graph.exportPNG(); }); } },
      { icon: '💡', label: 'Storage & help', hint: 'Info', run: openStorageModal }
    ];
    for (const type of Object.keys(A.osint.TYPES)) {
      const t = A.osint.TYPES[type];
      cmds.push({ icon: t.icon, label: 'New ' + t.label.toLowerCase(), hint: 'Entity type', run: () => openCreateModal({ type }) });
    }
    return cmds;
  }

  function openPalette() {
    const commands = paletteCommands();
    let visible = [];
    let activeIdx = 0;
    openModal(
      '<div class="palette">' +
        '<div class="palette-input-wrap"><span class="pi-ic">⌘</span><input id="pal-input" class="palette-input autofocus" placeholder="Type a note title or a command…" autocomplete="off" spellcheck="false" data-select="false"></div>' +
        '<div id="pal-list" class="palette-list"></div>' +
        '<div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></div>' +
      '</div>',
      (m) => {
        const input = m.querySelector('#pal-input');
        const list = m.querySelector('#pal-list');

        const build = () => {
          const query = input.value.trim();
          const lower = query.toLowerCase();
          const notes = sortedNotes().filter((n) => !lower ||
            n.title.toLowerCase().includes(lower) ||
            (n.aliases || []).some((a) => a.toLowerCase().includes(lower)) ||
            (n.tags || []).some((t) => t.toLowerCase().includes(lower))).slice(0, 12);
          const cmds = commands.filter((c) => !lower || c.label.toLowerCase().includes(lower) || (c.hint || '').toLowerCase().includes(lower)).slice(0, 12);
          visible = [];
          for (const n of notes) visible.push({ kind: 'note', note: n });
          for (const c of cmds) visible.push({ kind: 'cmd', cmd: c });
          if (activeIdx >= visible.length) activeIdx = Math.max(0, visible.length - 1);

          let html = '';
          if (notes.length) {
            html += '<div class="pal-section">Notes</div>';
            for (const n of notes) {
              const idx = visible.findIndex((v) => v.kind === 'note' && v.note.id === n.id);
              const meta = A.osint.typeMeta(n.type);
              html += '<button type="button" class="pal-item' + (idx === activeIdx ? ' active' : '') + '" data-i="' + idx + '">' +
                '<span class="ci-ic" style="border-color:' + meta.color + '">' + meta.icon + '</span>' +
                '<span class="pal-main"><span class="pal-title">' + esc(n.title) + '</span>' +
                '<span class="pal-sub">' + esc(meta.label) + (n.tags.length ? ' · #' + esc(n.tags[0]) : '') + '</span></span></button>';
            }
          }
          if (cmds.length) {
            html += '<div class="pal-section">Commands</div>';
            for (const c of cmds) {
              const idx = visible.findIndex((v) => v.kind === 'cmd' && v.cmd === c);
              html += '<button type="button" class="pal-item' + (idx === activeIdx ? ' active' : '') + '" data-i="' + idx + '">' +
                '<span class="pal-ic">' + c.icon + '</span>' +
                '<span class="pal-main"><span class="pal-title">' + esc(c.label) + '</span></span>' +
                '<span class="pal-hint">' + esc(c.hint || '') + '</span></button>';
            }
          }
          if (!visible.length) html = '<div class="pal-empty">No notes or commands match “' + esc(query) + '”.</div>';
          list.innerHTML = html;
          const ae = list.querySelector('.pal-item.active');
          if (ae) ae.scrollIntoView({ block: 'nearest' });
        };

        const runIdx = (i) => {
          const it = visible[i];
          if (!it) return;
          closeModal();
          if (it.kind === 'note') openNote(it.note.id);
          else it.cmd.run();
        };

        input.addEventListener('input', () => { activeIdx = 0; build(); });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(visible.length - 1, activeIdx + 1); build(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); build(); }
          else if (e.key === 'Enter') { e.preventDefault(); runIdx(activeIdx); }
        });
        list.addEventListener('mousemove', (e) => {
          const it = e.target.closest('.pal-item');
          if (!it) return;
          const i = Number(it.getAttribute('data-i'));
          if (i !== activeIdx) {
            activeIdx = i;
            qa('.pal-item', list).forEach((el) => el.classList.toggle('active', Number(el.getAttribute('data-i')) === activeIdx));
          }
        });
        list.addEventListener('mousedown', (e) => {
          const it = e.target.closest('.pal-item');
          if (!it) return;
          e.preventDefault();
          runIdx(Number(it.getAttribute('data-i')));
        });
        build();
      }
    );
  }

  /* ================= storage / backup ================= */
  function openStorageModal() {
    const info = state.serverInfo || {};
    const disk = V.mode === 'disk';
    openModal(
      '<div class="modal-head"><h3>💡 Storage &amp; help</h3><button class="icon-btn modal-x" type="button">×</button></div>' +
      '<div class="modal-body storage-info">' +
        '<div class="storage-pill ' + (disk ? 'disk' : 'local') + '">' + (disk ? '● Disk vault — Markdown files + live scanner' : '● Browser vault — localStorage only (scanner offline)') + '</div>' +
        (disk
          ? '<p>Your notes are plain <code>.md</code> files in:</p><pre class="code-block">' + esc(info.vault || 'vault/') + '</pre><p>The same folder opens as an Obsidian vault: YAML front matter, <code>[[wiki links]]</code> and tags are compatible. The handle scanner runs through this local server and only contacts its fixed platform list when you press Scan.</p>'
          : '<p>LeakedWiki.site is running without the local server, so notes live in browser <code>localStorage</code> (key <code>leakedwiki:vault:v1</code>) and the live nickname scanner is offline.</p>' +
            '<p>To use real Markdown files and the scanner, start the local server:</p><pre class="code-block">double-click  start.bat\nor:  python server.py</pre>' +
            '<p>Then open <code>http://127.0.0.1:8765</code>. The server binds to 127.0.0.1 only and has no third-party dependencies.</p>') +
        '<p class="hint">Pivots are plain links; external sites open only when you click them. No accounts, no telemetry, no network calls on startup. Backups are plain JSON files you download yourself. Public data only — respect local law and platform terms.</p>' +
        '<div class="modal-foot"><button class="btn" id="st-export" type="button">⤓ Export backup</button><button class="btn" id="st-import" type="button">⤒ Import backup</button><button class="btn primary modal-cancel" type="button">Done</button></div>' +
      '</div>',
      (m) => {
        m.querySelector('#st-export').addEventListener('click', () => { closeModal(); exportVault(); });
        m.querySelector('#st-import').addEventListener('click', () => { closeModal(); importVault(); });
      }
    );
  }

  function exportVault() {
    const data = V.exportData();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    U.download('leakedwiki-backup-' + stamp + '.json', JSON.stringify(data, null, 2), 'application/json');
    toast('Exported ' + data.files.length + ' note' + (data.files.length === 1 ? '' : 's') + ' to leakedwiki-backup-' + stamp + '.json');
  }

  function importVault() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      try {
        const text = await file.text();
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error('File is not valid JSON'); }
        if (!data || !Array.isArray(data.files)) throw new Error('Not a LeakedWiki.site backup (missing "files")');
        const res = await V.importFiles(data.files);
        refreshSidebar();
        if (res.added) {
          const brief = res.notes.find((n) => /brief/i.test(n.title)) || res.notes[0];
          openNote(brief.id);
        }
        toast('Imported ' + res.added + ' note' + (res.added === 1 ? '' : 's') + (res.skipped ? ' · skipped ' + res.skipped + ' duplicate' + (res.skipped === 1 ? '' : 's') : ''), res.added ? 'info' : 'error');
      } catch (err) {
        toast('Import failed: ' + ((err && err.message) || 'unknown error'), 'error', 5000);
      }
    });
    input.click();
  }

  /* ================= demo ================= */
  async function loadDemo() {
    try {
      await V.flush();
      const existing = V.byTitle(A.DEMO_BRIEF_TITLE);
      if (existing) { openNote(existing.id); toast('Demo case is already in your vault'); return; }
      let created = 0;
      let briefNote = null;
      for (const raw of A.DEMO_NOTES) {
        const payload = {
          title: raw.title, type: raw.type, tags: raw.tags || [], aliases: raw.aliases || [],
          attrs: raw.attrs || {}, lat: raw.lat, lng: raw.lng, body: raw.body || ''
        };
        let note = null;
        try { note = await V.createNote(payload); }
        catch (e) {
          try { note = await V.createNote(Object.assign({}, payload, { title: raw.title + ' (demo)' })); }
          catch (e2) { console.warn('Demo note skipped:', raw.title, e2); }
        }
        if (note) {
          created++;
          if (raw.title === A.DEMO_BRIEF_TITLE) briefNote = note;
        }
      }
      if (briefNote) {
        openNote(briefNote.id);
        toast('Demo case loaded — ' + created + ' fictional notes');
      } else toast('Could not load the demo case', 'error');
    } catch (err) {
      toast('Demo failed: ' + ((err && err.message) || err), 'error', 5000);
    }
  }

  /* ================= map helpers ================= */
  function createLocationAt(lat, lng) {
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng)) return;
    const base = 'Location ' + lat.toFixed(4) + ', ' + lng.toFixed(4);
    let title = base;
    let i = 2;
    while (V.byTitle(title)) title = base + ' (' + (i++) + ')';
    const active = V.byId(state.activeId);
    const tags = [];
    if (active) {
      const c = active.tags.find((t) => t.toLowerCase().startsWith('case/'));
      if (c) tags.push(c);
    }
    V.createNote({ title, type: 'location', tags, lat, lng, body: 'Pinned on the map on ' + U.fmtDate(U.nowISO()) + '.' })
      .then((note) => {
        openNote(note.id);
        toast('Location note created — rename it and add details');
        setTimeout(() => { const t = q('#ed-title'); if (t) { t.focus(); t.select(); } }, 100);
      })
      .catch((err) => toast('Could not create location: ' + ((err && err.message) || err), 'error', 4500));
  }

  function showNoteOnMap(note) {
    if (!note) return;
    if (note.lat == null || note.lng == null || !isFinite(Number(note.lat)) || !isFinite(Number(note.lng))) {
      toast('This note has no coordinates yet', 'error');
      return;
    }
    setView('map');
    requestAnimationFrame(() => { if (map) map.focusNote(note.id); });
  }

  /* ================= dashboard ================= */
  function renderDashboard() {
    const el = q('#dashboard');
    if (!el) return;
    const notes = V.notes;
    const st = V.stats();
    const recent = sortedNotes().slice(0, 8);
    const tags = V.allTags();
    const cases = tags.filter((t) => t.name.toLowerCase().startsWith('case/'));
    const typeCounts = [];
    for (const key of Object.keys(A.osint.TYPES)) {
      const c = notes.filter((n) => n.type === key).length;
      if (c) typeCounts.push({ key, c, meta: A.osint.TYPES[key] });
    }
    typeCounts.sort((a, b) => b.c - a.c || a.meta.label.localeCompare(b.meta.label));
    const demoLoaded = !!V.byTitle(A.DEMO_BRIEF_TITLE);

    const statCard = (label, value, sub) =>
      '<div class="stat"><div class="stat-value">' + value + '</div><div class="stat-label">' + label + '</div>' +
      (sub ? '<div class="stat-sub">' + sub + '</div>' : '') + '</div>';

    let html = '<div class="dash">';

    html += '<section class="dash-hero"><div class="dh-left">' +
      '<div class="dh-kicker">// LEAKEDWIKI.SITE — DARK OSINT TERMINAL</div>' +
      '<h1>LEAKED<span>WIKI</span><small class="hero-tld">.site</small></h1>' +
      '<p>Local-first OSINT notebook + live nickname &amp; phone scanner. Trace a handle across 15 public platforms or run a phone number through offline carrier/region intel and public web mentions, save results as linked Markdown notes, and explore the network as a force-directed graph and offline world map.</p>' +
      '<div class="dh-actions">' +
        '<button class="btn primary scan-cta" data-dash="scan">🎯 Scan nickname</button>' +
        '<button class="btn" data-dash="new">＋ New entity</button>' +
        '<button class="btn" data-dash="extract">⚡ Extract indicators</button>' +
        (demoLoaded ? '' : '<button class="btn" data-dash="demo">🎬 Load demo case</button>') +
        '<button class="btn" data-dash="graph">🕸️ Graph</button>' +
        '<button class="btn" data-dash="map">🗺️ Map</button>' +
      '</div></div>' +
      '<div class="dh-stats">' +
        statCard('Notes', st.notes) +
        statCard('Links', st.links, st.unresolved ? st.unresolved + ' unresolved' : (st.links ? 'all resolved' : '')) +
        statCard('Pinned on map', st.geo) +
        statCard('Tags', st.tags) +
      '</div></section>';

    html += '<div class="dash-grid">';

    // Recent notes
    html += '<section class="card"><div class="card-head"><h3>Recent notes</h3>' +
      (notes.length ? '<button class="btn small" data-dash="graph">Open graph →</button>' : '') + '</div>';
    if (recent.length) {
      html += '<div class="recent-list">' + recent.map((n) => {
        const m = A.osint.typeMeta(n.type);
        const tagsHtml = (n.tags || []).slice(0, 2).map((t) => '#' + esc(t)).join(' ');
        return '<button class="recent-item" data-open-note="' + esc(n.id) + '">' +
          '<span class="ci-ic" style="border-color:' + m.color + '">' + m.icon + '</span>' +
          '<span class="recent-main"><span class="recent-title">' + esc(n.title) + '</span>' +
          '<span class="recent-sub">' + esc(m.label) + (tagsHtml ? ' · ' + tagsHtml : '') + ' · ' + esc(U.fmtDateTime(n.updated)) + '</span></span>' +
          '<span class="ci-go">›</span></button>';
      }).join('') + '</div>';
    } else {
      html += '<div class="dash-empty"><p>No notes yet. Scan a nickname, create your first entity, or load the fictional demo case to see how notes, links, the graph and the map fit together.</p>' +
        '<div class="dh-actions"><button class="btn primary scan-cta" data-dash="scan">🎯 Scan nickname</button><button class="btn" data-dash="new">＋ New entity</button><button class="btn" data-dash="demo">🎬 Load demo case</button></div></div>';
    }
    html += '</section>';

    // Composition + cases
    html += '<section class="card"><div class="card-head"><h3>Vault composition</h3><span class="hint">' + st.notes + ' note' + (st.notes === 1 ? '' : 's') + '</span></div>';
    if (typeCounts.length) {
      const maxC = typeCounts[0].c;
      html += '<div class="bars">' + typeCounts.map((t) =>
        '<div class="bar-row"><span class="bar-label">' + t.meta.icon + ' ' + esc(t.meta.label) + '</span>' +
        '<span class="bar-track"><span class="bar-fill" style="width:' + Math.max(6, Math.round((t.c / maxC) * 100)) + '%;background:' + t.meta.color + '"></span></span>' +
        '<span class="bar-count">' + t.c + '</span></div>').join('') + '</div>';
    } else {
      html += '<div class="dash-empty small">Type distribution appears once notes exist.</div>';
    }
    html += '<div class="card-head sub"><h3>Cases</h3><span class="hint">tag: case/…</span></div>';
    if (cases.length) {
      html += '<div class="case-chips">' + cases.map((c) => '<button class="case-chip" data-case="' + esc(c.name) + '">#' + esc(c.name) + ' <b>' + c.count + '</b></button>').join('') + '</div>';
    } else {
      html += '<div class="dash-empty small">Tag notes with e.g. <code>case/demo</code> to group them into cases.</div>';
    }
    html += '</section>';

    // Roadmap
    html += '<section class="card roadmap"><div class="card-head"><h3>Roadmap</h3><span class="hint">full version in ROADMAP.md</span></div><div class="roadmap-list">';
    for (const ms of ROADMAP) {
      const stateLabel = ms.state === 'done' ? '✓ shipped' : ms.state === 'next' ? 'next up' : ms.state === 'planned' ? 'planned' : 'vision';
      html += '<div class="rm-item ' + ms.state + '"><div class="rm-head">' +
        '<span class="rm-ver">' + esc(ms.version) + '</span><span class="rm-name">' + esc(ms.name) + '</span><span class="rm-state">' + stateLabel + '</span></div>' +
        '<ul class="rm-points">' + ms.items.map((it) => '<li class="' + (ms.state === 'done' ? 'done' : '') + '">' + (ms.state === 'done' ? '✓' : '○') + ' ' + esc(it) + '</li>').join('') + '</ul></div>';
    }
    html += '</div></section>';

    // Backup & shortcuts
    const shortcuts = [
      ['Ctrl K · O', 'Command palette / quick open'],
      ['Ctrl S', 'Save now'],
      ['Ctrl B', 'Toggle sidebar'],
      ['Ctrl I', 'Toggle inspector'],
      ['Alt 1–5', 'Note · Graph · Map · Scan · Dashboard'],
      ['Tab', 'Indent in note body'],
      ['Esc', 'Close dialog']
    ];
    html += '<section class="card"><div class="card-head"><h3>Backup &amp; shortcuts</h3></div>' +
      '<div class="backup-actions"><button class="btn" data-dash="export">⤓ Export backup (JSON)</button><button class="btn" data-dash="import">⤒ Import backup</button></div>' +
      '<div class="shortcut-list">' + shortcuts.map((s) => '<div class="shortcut"><kbd>' + esc(s[0]) + '</kbd><span>' + esc(s[1]) + '</span></div>').join('') + '</div>' +
      '<p class="hint storage-note">Storage: ' + (V.mode === 'disk'
        ? 'Markdown files in your vault folder — Obsidian-compatible.'
        : 'browser localStorage — start <code>server.py</code> to use a Markdown folder.') + '</p>' +
      '</section>';

    html += '</div></div>';
    el.innerHTML = html;
    el.scrollTop = 0;
  }

  /* ================= event wiring ================= */
  function bindTopbar() {
    qa('#view-tabs .tab').forEach((b) => b.addEventListener('click', () => setView(b.getAttribute('data-view'))));
    q('#btn-palette').addEventListener('click', openPalette);
    q('#mode-pill').addEventListener('click', openStorageModal);
    q('#btn-context').addEventListener('click', toggleContext);
    q('#btn-sidebar').addEventListener('click', toggleSidebar);
    const graphRoot = q('#graph-root');
    if (graphRoot) {
      graphRoot.addEventListener('click', (e) => {
        if (e.target.closest('[data-graph-new]')) openCreateModal();
      });
    }
  }

  function bindSidebar() {
    const side = q('#sidebar');
    side.addEventListener('click', (e) => {
      const chip = e.target.closest('#side-types .chip');
      if (chip) { state.filterType = chip.getAttribute('data-type'); refreshSidebar(); return; }
      const row = e.target.closest('.note-row');
      if (row) { openNote(row.getAttribute('data-id')); return; }
      if (e.target.closest('#btn-new')) { openCreateModal(); return; }
      if (e.target.closest('#btn-new-note')) { openCreateModal({ type: 'note' }); return; }
    });
    q('#side-search').addEventListener('input', (e) => { state.search = e.target.value; refreshSidebar(); });
  }

  function bindDashboard() {
    q('#dashboard').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-dash]');
      if (btn) {
        const action = btn.getAttribute('data-dash');
        if (action === 'new') openCreateModal();
        else if (action === 'extract') openExtractModal(null);
        else if (action === 'demo') loadDemo();
        else if (action === 'graph') setView('graph');
        else if (action === 'map') setView('map');
        else if (action === 'scan') setView('scan');
        else if (action === 'export') exportVault();
        else if (action === 'import') importVault();
        return;
      }
      const openBtn = e.target.closest('[data-open-note]');
      if (openBtn) { openNote(openBtn.getAttribute('data-open-note')); return; }
      const caseBtn = e.target.closest('[data-case]');
      if (caseBtn) {
        const tag = caseBtn.getAttribute('data-case');
        const hit = sortedNotes().find((n) => n.tags.some((t) => t.toLowerCase() === tag.toLowerCase()));
        const si = q('#side-search');
        if (si) { si.value = tag; state.search = tag; }
        state.filterType = 'all';
        refreshSidebar();
        if (hit) openNote(hit.id);
      }
    });
  }

  function bindGlobalKeys() {
    document.addEventListener('keydown', (e) => {
      const key = (e.key || '').toLowerCase();
      if (e.key === 'Escape') {
        if (modalOpen()) { e.preventDefault(); closeModal(); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (key === 'k' || key === 'o')) { e.preventDefault(); openPalette(); return; }
      if ((e.ctrlKey || e.metaKey) && key === 's') {
        e.preventDefault();
        const active = A.Editor.current();
        if (active && V.byId(active.id)) {
          V.saveNow(active).then(() => {
            if (V._pending.size === 0) toast('Saved ✓');
            else toast('Could not save — check storage', 'error');
          });
        } else {
          V.flush().then(() => toast('Vault saved ✓'));
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === 'b') { e.preventDefault(); toggleSidebar(); return; }
      if ((e.ctrlKey || e.metaKey) && key === 'i') { e.preventDefault(); toggleContext(); return; }
      if (e.altKey && !e.ctrlKey && !e.metaKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
        e.preventDefault();
        setView(['note', 'graph', 'map', 'scan', 'dashboard'][Number(e.key) - 1]);
      }
    });
  }

  /* ================= boot ================= */
  document.addEventListener('DOMContentLoaded', async () => {
    state.sidebarOpen = window.innerWidth > 940;
    state.contextOpen = window.innerWidth > 1260;
    applyLayout();
    bindTopbar();
    bindSidebar();
    bindDashboard();
    bindGlobalKeys();

    V.onStatus = (status, err) => A.Editor.setSaveStatus(status, err);
    V.onChange = (kind, detail) => onVaultChange(kind, detail);

    // Try hard not to lose the last few keystrokes when a tab is closed or backgrounded.
    window.addEventListener('beforeunload', () => {
      if (V._pending && V._pending.size) { try { V.flush(); } catch (e) { /* ignore */ } }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && V._pending && V._pending.size) { try { V.flush(); } catch (e) { /* ignore */ } }
    });

    try {
      await V.init();
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        if (res.ok) state.serverInfo = await res.json();
      } catch (e) { /* local mode */ }
    } catch (err) {
      console.error(err);
      toast('Could not load vault: ' + ((err && err.message) || err), 'error', 6000);
    }

    updateModePill();
    refreshSidebar();
    if (A.Scan) A.Scan.init();

    if (V.notes.length) {
      setView('note');
      openNote(sortedNotes()[0].id);
    } else {
      setView('dashboard');
      A.Editor.renderEmpty();
    }
  });

  A.app = {
    openNote, openCreateModal, openExtractModal, requestDelete, showNoteOnMap,
    setView, loadDemo, toast, openModal, closeModal, refreshSidebar,
    getState: () => state, renderDashboard,
    _debug: () => ({ graph, map, scan: A.Scan })
  };
})();
