/* LeakedWiki.site — note editor and inspector (context) panel */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const U = A.util;
  const esc = U.esc;

  const q = (sel, root) => (root || document).querySelector(sel);
  const qa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const Ed = {
    note: null,
    preview: false,
    lastStatus: 'saved',
    contextTimer: null,
    _lastErrToast: 0
  };

  function V() { return A.Vault; }
  function hasCoords(note) {
    return note && note.lat !== null && note.lat !== undefined && note.lng !== null && note.lng !== undefined &&
      isFinite(Number(note.lat)) && isFinite(Number(note.lng));
  }
  function save(note) { V().scheduleSave(note); }
  function scheduleContextRefresh(ms) {
    clearTimeout(Ed.contextTimer);
    Ed.contextTimer = setTimeout(() => {
      if (Ed.note && document.body.contains(q('#note-area'))) renderContext(Ed.note);
    }, ms == null ? 350 : ms);
  }

  /* ---------------- save status ---------------- */
  function paintSaveStatus() {
    const el = q('#ed-save');
    if (!el) return;
    const d = new Date();
    const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
    if (Ed.lastStatus === 'saving') {
      el.textContent = 'Saving…';
      el.className = 'save-state saving';
      el.title = '';
    } else if (Ed.lastStatus === 'saved') {
      el.textContent = 'Saved ✓ ' + t;
      el.className = 'save-state saved';
      el.title = V().mode === 'disk' ? 'Stored as Markdown in your vault folder' : 'Stored in browser localStorage';
    } else {
      el.textContent = 'Not saved ⚠';
      el.className = 'save-state error';
    }
  }

  Ed.setSaveStatus = function (status, err) {
    Ed.lastStatus = status;
    const el = q('#ed-save');
    if (el && status === 'saved') {
      const d = new Date();
      const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
      el.textContent = 'Saved ✓ ' + t;
      el.className = 'save-state saved';
      el.title = V().mode === 'disk' ? 'Stored as Markdown in your vault folder' : 'Stored in browser localStorage';
    } else if (el && status === 'saving') {
      el.textContent = 'Saving…';
      el.className = 'save-state saving';
      el.title = '';
    } else if (status === 'error') {
      const msg = (err && err.message) || 'Unknown storage error';
      if (el) { el.textContent = 'Not saved ⚠'; el.className = 'save-state error'; el.title = msg; }
      if (Date.now() - Ed._lastErrToast > 6000) {
        Ed._lastErrToast = Date.now();
        A.app.toast('Save failed: ' + msg, 'error', 4500);
      }
    }
  };

  /* ---------------- inspector (context) panel ---------------- */
  function factsFor(note) {
    const facts = [];
    if (note.type === 'email') {
      facts.push({ label: 'Gravatar MD5', value: U.md5(String(note.title).trim().toLowerCase()) });
    } else if (note.type === 'phone') {
      const p = A.osint.normalizePhone(note.title);
      if (p.e164) facts.push({ label: 'E.164', value: p.e164 + (p.assumed ? ' (assumed +1)' : '') });
      if (p.country) facts.push({ label: 'Region', value: p.country });
    } else if (note.type === 'ip') {
      facts.push({ label: 'Reverse DNS hint', value: (note.attrs && note.attrs.reverseDns) || '—' });
    }
    if (hasCoords(note)) facts.push({ label: 'Coordinates', value: Number(note.lat).toFixed(5) + ', ' + Number(note.lng).toFixed(5) });
    return facts.filter((f) => f.value && f.value !== '—');
  }

  function groupOutgoing(note) {
    const map = new Map();
    for (const l of V().outgoing(note)) {
      const key = l.note ? l.note.id : 'missing:' + l.target.toLowerCase();
      if (!map.has(key)) map.set(key, { note: l.note, target: l.target, labels: [], count: 0 });
      const g = map.get(key);
      g.count++;
      if (l.label && !g.labels.includes(l.label)) g.labels.push(l.label);
    }
    return Array.from(map.values());
  }

  function renderContext(note) {
    const ctx = q('#context');
    if (!ctx) return;
    if (!note) {
      ctx.innerHTML = '<div class="ctx-head"><div class="ctx-title">Inspector</div></div><div class="ctx-empty">Open a note to see OSINT pivots, normalized values, outgoing links and backlinks.</div>';
      return;
    }
    const groups = A.osint.pivotsFor(note);
    const facts = factsFor(note);
    const outgoing = groupOutgoing(note);
    const backlinks = V().backlinks(note.id);
    let totalPivots = 0;
    groups.forEach((g) => { totalPivots += g.links.length; });

    let html = '<div class="ctx-head"><div class="ctx-title">Inspector</div>' +
      '<button class="btn small" id="ctx-copy-title" title="Copy title / indicator">⧉ Copy value</button></div>';

    if (facts.length) {
      html += '<div class="ctx-card"><div class="ctx-card-title">Normalized</div>' +
        facts.map((f) => '<div class="fact"><span class="fact-k">' + esc(f.label) + '</span><button class="fact-v" data-copy="' + esc(f.value) + '" title="Click to copy">' + esc(f.value) + '</button></div>').join('') +
        '</div>';
    }

    html += '<div class="ctx-card"><div class="ctx-card-title">Pivots <span class="count">' + totalPivots + '</span></div>' +
      '<div class="ctx-sub">External lookups — open in a new tab only when you click</div>';
    if (!groups.length) html += '<div class="conn-empty">No pivots for this value.</div>';
    for (const g of groups) {
      html += '<div class="pivot-group"><div class="pivot-title">' + esc(g.group) + '</div><div class="pivot-links">' +
        g.links.map((l) => '<a class="pivot-link" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(l.label) + '</span><span class="ext">↗</span></a>').join('') +
        '</div></div>';
    }
    html += '</div>';

    html += '<div class="ctx-card"><div class="ctx-card-title">Connections <span class="count">' + (outgoing.length + backlinks.length) + '</span></div>';
    html += '<div class="conn-label">Outgoing · ' + outgoing.length + '</div>';
    if (!outgoing.length) {
      html += '<div class="conn-empty">No <code>[[links]]</code> yet. Use “Insert link” or type <code>[[Title]]</code> in the body.</div>';
    } else {
      html += '<div class="conn-list">';
      for (const g of outgoing) {
        if (g.note) {
          const m = A.osint.typeMeta(g.note.type);
          html += '<button class="conn-item" data-open-note="' + esc(g.note.id) + '"><span class="ci-ic" style="border-color:' + m.color + '">' + m.icon + '</span>' +
            '<span class="ci-main"><span class="ci-title">' + esc(g.note.title) + '</span>' +
            (g.labels.length ? '<span class="ci-rel">' + esc(g.labels.join(', ')) + '</span>' : '') +
            '</span><span class="ci-go">›</span></button>';
        } else {
          html += '<div class="conn-item missing"><span class="ci-ic">?</span><span class="ci-main"><span class="ci-title">' + esc(g.target) + '</span><span class="ci-rel">missing note</span></span>' +
            '<button class="btn small" data-create-missing="' + esc(g.target) + '">Create</button></div>';
        }
      }
      html += '</div>';
    }
    html += '<div class="conn-label second">Backlinks · ' + backlinks.length + '</div>';
    if (!backlinks.length) {
      html += '<div class="conn-empty">No note links to this entity yet.</div>';
    } else {
      html += '<div class="conn-list">';
      for (const b of backlinks.slice(0, 40)) {
        const m = A.osint.typeMeta(b.from.type);
        html += '<button class="conn-item backlink" data-open-note="' + esc(b.from.id) + '"><span class="ci-ic" style="border-color:' + m.color + '">' + m.icon + '</span>' +
          '<span class="ci-main"><span class="ci-title">' + esc(b.from.title) + '</span><span class="ci-snippet">' + esc(U.clip(b.context, 130)) + '</span></span></button>';
      }
      html += '</div>';
    }
    html += '</div>';
    ctx.innerHTML = html;

    ctx.onclick = async (e) => {
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        const ok = await U.copyText(copyBtn.getAttribute('data-copy'));
        A.app.toast(ok ? 'Copied to clipboard' : 'Copy failed', ok ? 'info' : 'error');
        return;
      }
      if (e.target.closest('#ctx-copy-title')) {
        const ok = await U.copyText(note.title);
        A.app.toast(ok ? 'Copied: ' + U.clip(note.title, 36) : 'Copy failed', ok ? 'info' : 'error');
        return;
      }
      const openBtn = e.target.closest('[data-open-note]');
      if (openBtn) { A.app.openNote(openBtn.getAttribute('data-open-note')); return; }
      const createBtn = e.target.closest('[data-create-missing]');
      if (createBtn) {
        const t = createBtn.getAttribute('data-create-missing');
        A.app.openCreateModal({ title: t, type: A.osint.guessType(t) });
      }
    };
  }

  Ed.renderContext = renderContext;

  /* ---------------- empty state ---------------- */
  Ed.renderEmpty = function () {
    Ed.note = null;
    clearTimeout(Ed.contextTimer);
    const area = q('#note-area');
    if (!area) return;
    area.innerHTML =
      '<div class="note-empty">' +
      '<div class="ne-mark">◈</div>' +
      '<h2>Start mapping an investigation</h2>' +
      '<p>LeakedWiki.site is your dark, local-first OSINT notebook. Trace nicknames, collect entities, evidence and links in plain Markdown. Pick a note on the left or jump in:</p>' +
      '<div class="ne-actions">' +
      '<button class="btn primary scan-cta" data-empty-action="scan">🎯 Scan nickname</button>' +
      '<button class="btn" data-empty-action="new">＋ New entity</button>' +
      '<button class="btn" data-empty-action="extract">⚡ Extract indicators</button>' +
      '<button class="btn" data-empty-action="demo">🎬 Load demo case</button>' +
      '<button class="btn" data-empty-action="graph">🕸️ Open graph</button>' +
      '<button class="btn" data-empty-action="map">🗺️ Open map</button>' +
      '</div>' +
      '<div class="ne-tips">' +
      '<div class="ne-tip"><b>SCAN a nickname.</b> The handle scanner probes 15 public platforms through your local server and can save every found profile straight into the vault as linked notes.</div>' +
      '<div class="ne-tip"><b>Link = structure.</b> Write <code>[[Jonas Keller]]</code> in a note body — the graph, backlinks and inspector pick it up automatically. Use <code>[[Target|relation]]</code> to label the connection.</div>' +
      '<div class="ne-tip"><b>Pivot &amp; extract.</b> Every entity type ships with lookup links (HIBP, RDAP, Shodan, crt.sh, maps…). “Extract indicators” turns raw text into typed notes.</div>' +
      '</div>' +
      '</div>';
    qa('[data-empty-action]', area).forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-empty-action');
        if (action === 'scan') A.app.setView('scan');
        else if (action === 'new') A.app.openCreateModal();
        else if (action === 'extract') A.app.openExtractModal(null);
        else if (action === 'demo') A.app.loadDemo();
        else if (action === 'graph') A.app.setView('graph');
        else if (action === 'map') A.app.setView('map');
      });
    });
    renderContext(null);
  };

  /* ---------------- rendering ---------------- */
  function attrRows(note) {
    const keys = Object.keys(note.attrs || {});
    if (!keys.length) return '<div class="attrs-empty">No attributes yet — add facts like <code>source</code>, <code>provider</code> or <code>registrar</code>.</div>';
    return keys.map((k) =>
      '<div class="attr-row" data-key="' + esc(k) + '">' +
      '<input class="input attr-key" value="' + esc(k) + '" spellcheck="false" title="Field name (Enter to apply)" autocomplete="off">' +
      '<input class="input attr-val" value="' + esc(note.attrs[k] || '') + '" placeholder="value" spellcheck="false" autocomplete="off">' +
      '<button class="icon-btn small attr-del" type="button" title="Remove field">×</button>' +
      '</div>').join('');
  }

  function bindAttrs(note) {
    const attrsEl = q('#ed-attrs');
    const suggestEl = q('#ed-attr-suggestions');
    const dl = q('#ed-attr-suggest');
    if (!attrsEl) return;
    const tpl = A.osint.typeMeta(note.type).attrs || [];

    qa('.attr-row', attrsEl).forEach((row) => {
      const key = row.getAttribute('data-key');
      const keyIn = q('.attr-key', row);
      const valIn = q('.attr-val', row);
      const del = q('.attr-del', row);

      keyIn.addEventListener('change', () => {
        const nk = A.osint.sanitizeAttrKey(keyIn.value);
        if (!nk) { A.app.toast('Field name cannot be empty', 'error'); refreshAttrs(); return; }
        if (nk === key) { keyIn.value = nk; return; }
        if (Object.prototype.hasOwnProperty.call(note.attrs, nk)) {
          A.app.toast('Field "' + nk + '" already exists', 'error');
          refreshAttrs();
          return;
        }
        const val = note.attrs[key];
        delete note.attrs[key];
        note.attrs[nk] = val;
        save(note);
        refreshAttrs();
        A.app.refreshSidebar();
        scheduleContextRefresh(150);
      });
      keyIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); keyIn.blur(); }
      });
      valIn.addEventListener('input', () => { note.attrs[key] = valIn.value; save(note); });
      valIn.addEventListener('change', () => { scheduleContextRefresh(150); A.app.refreshSidebar(); });
      del.addEventListener('click', () => {
        delete note.attrs[key];
        save(note);
        refreshAttrs();
        A.app.refreshSidebar();
        scheduleContextRefresh(100);
      });
    });

    function refreshAttrs() {
      attrsEl.innerHTML = attrRows(note);
      bindAttrs(note);
      renderSuggestions();
      updateDatalist();
    }
    function renderSuggestions() {
      const sugg = tpl.filter((k) => !Object.prototype.hasOwnProperty.call(note.attrs, k));
      if (!suggestEl) return;
      suggestEl.innerHTML = sugg.length
        ? '<span class="suggest-label">Suggested:</span>' + sugg.map((k) => '<button type="button" class="suggest-chip" data-attr="' + esc(k) + '">＋ ' + esc(k) + '</button>').join('')
        : '';
      qa('.suggest-chip', suggestEl).forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.getAttribute('data-attr');
          if (Object.prototype.hasOwnProperty.call(note.attrs, k)) return;
          note.attrs[k] = '';
          save(note);
          refreshAttrs();
          const rows = qa('.attr-row', attrsEl);
          const last = rows[rows.length - 1];
          if (last) { const vi = q('.attr-val', last); if (vi) vi.focus(); }
        });
      });
    }
    function updateDatalist() {
      if (!dl) return;
      const names = tpl.concat(['source', 'url', 'notes', 'firstSeen']).filter((v, i, a) => a.indexOf(v) === i);
      dl.innerHTML = names.map((k) => '<option value="' + esc(k) + '"></option>').join('');
    }
    renderSuggestions();
    updateDatalist();
  }

  /* ---------------- password-locked notes ---------------- */
  function renderLocked(note) {
    const area = q('#note-area');
    if (!area) return;
    const meta = A.osint.typeMeta(note.type);
    const hint = (note.attrs && note.attrs.lockHint) || '';
    area.innerHTML =
      '<div class="note-wrap">' +
        '<div class="note-topline">' +
          '<div class="note-file" title="Vault file">📄 <span id="ed-file-name">' + esc(note.file) + '</span></div>' +
          '<div class="note-top-actions">' +
            '<button class="btn small danger" id="ed-delete" title="Delete note">Delete</button>' +
          '</div>' +
        '</div>' +
        '<div class="note-title-row">' +
          '<span class="title-icon" style="border-color:' + meta.color + ';color:' + meta.color + '">🔒</span>' +
          '<input id="ed-title" class="ed-title" type="text" value="' + esc(note.title) + '" readonly>' +
        '</div>' +
        '<div class="lock-card">' +
          '<div class="lock-mark">🔒</div>' +
          '<h3>Password-protected note</h3>' +
          '<p>This note is encrypted at rest with <b>AES-256-GCM</b> (key derived with PBKDF2-SHA256). The body and attributes are unreadable until the password is entered — only the title, type and tags are visible in the vault list.</p>' +
          (hint ? '<div class="lock-hint">Hint: ' + esc(hint) + '</div>' : '') +
          '<div class="lock-row">' +
            '<input id="lock-pass" class="input" type="password" placeholder="Password" autocomplete="off" spellcheck="false">' +
            '<button id="lock-unlock" class="btn primary" type="button">🔓 Unlock</button>' +
          '</div>' +
          '<div id="lock-msg" class="lock-msg"></div>' +
          '<div class="lock-foot">Forgotten passwords cannot be recovered — there is no backdoor.</div>' +
        '</div>' +
      '</div>';

    const input = q('#lock-pass');
    const msg = q('#lock-msg');
    const attempt = async () => {
      if (!input.value) { input.focus(); return; }
      msg.textContent = 'Deriving key…';
      msg.className = 'lock-msg';
      try {
        const plain = await A.NoteLock.unlockNote(note, input.value);
        A.NoteLock.setUnlocked(note.id, plain);
        input.value = '';
        Ed.render();
        A.app.toast('Note unlocked in memory');
      } catch (err) {
        msg.textContent = (err && err.message) || 'Could not unlock';
        msg.className = 'lock-msg error';
        input.classList.add('shake');
        setTimeout(() => input.classList.remove('shake'), 450);
        input.select();
      }
    };
    q('#lock-unlock').addEventListener('click', attempt);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); attempt(); } });
    q('#ed-delete').addEventListener('click', () => A.app.requestDelete(note));
    renderContext(note);
    setTimeout(() => { try { input.focus(); } catch (err) { /* ignore */ } }, 40);
  }

  function renderUnlocked(note) {
    const area = q('#note-area');
    if (!area) return;
    const plain = A.NoteLock.getUnlocked(note.id) || { attrs: {}, body: '' };
    const attrs = plain.attrs || {};
    const body = plain.body || '';
    const meta = A.osint.typeMeta(note.type);
    const attrKeys = Object.keys(attrs).filter((k) => attrs[k] !== '' && attrs[k] != null);

    area.innerHTML =
      '<div class="note-wrap">' +
        '<div class="note-topline">' +
          '<div class="note-file" title="Vault file">🔒 <span id="ed-file-name">' + esc(note.file) + '</span></div>' +
          '<div class="note-top-actions">' +
            '<span class="lock-badge">UNLOCKED · MEMORY ONLY</span>' +
            '<button class="btn small" id="ed-export" title="Download the decrypted note as Markdown">⤓ .md</button>' +
            '<button class="btn small" id="ed-relock" title="Forget the decrypted content and show the lock screen again">🔒 Lock again</button>' +
            '<button class="btn small danger" id="ed-delete" title="Delete note">Delete</button>' +
          '</div>' +
        '</div>' +
        '<div class="note-title-row">' +
          '<span class="title-icon" style="border-color:' + meta.color + ';color:' + meta.color + '">' + meta.icon + '</span>' +
          '<input id="ed-title" class="ed-title" type="text" value="' + esc(note.title) + '" readonly>' +
        '</div>' +
        '<div class="lock-unlocked-note">Decrypted in memory only. This view is read-only — nothing here is written back in plaintext. Press <b>Lock again</b> to forget it.</div>' +
        (attrKeys.length
          ? '<div class="ed-section"><div class="ed-section-head"><span class="field-label">Attributes</span><span class="hint">decrypted</span></div>' +
            '<div class="lock-attrs">' + attrKeys.map((k) => '<div class="lock-attr"><span class="lock-attr-k">' + esc(k) + '</span><span class="lock-attr-v">' + esc(String(attrs[k])) + '</span></div>').join('') + '</div></div>'
          : '') +
        '<div class="ed-section"><div class="ed-section-head"><span class="field-label">Body</span><span class="hint">decrypted Markdown preview</span></div>' +
          '<div class="ed-preview md lock-body">' + A.md.render(body, (t) => V().resolve(t)) + '</div></div>' +
      '</div>';

    q('#ed-relock').addEventListener('click', () => {
      A.NoteLock.relock(note.id);
      Ed.render();
      A.app.toast('Note locked again');
    });
    q('#ed-delete').addEventListener('click', () => A.app.requestDelete(note));
    q('#ed-export').addEventListener('click', () => {
      let md = '---\nid: ' + note.id + '\ntitle: ' + JSON.stringify(note.title) + '\ntype: ' + note.type + '\ntags: ' + JSON.stringify(note.tags || []) + '\n';
      attrKeys.forEach((k) => { md += 'attr.' + k + ': ' + JSON.stringify(String(attrs[k])) + '\n'; });
      md += '---\n\n' + body;
      U.download(note.file, md, 'text/markdown');
      A.app.toast('Exported decrypted ' + note.file);
    });
    const bodyEl = q('.lock-body', area);
    if (bodyEl) {
      bodyEl.addEventListener('click', (e) => {
        const a = e.target.closest('a.wikilink');
        if (!a) return;
        e.preventDefault();
        const target = a.getAttribute('data-target');
        const hit = V().resolve(target);
        if (hit) A.app.openNote(hit.id);
        else A.app.openCreateModal({ title: target, type: A.osint.guessType(target) });
      });
    }
    renderContext(note);
  }

  function openLockModal(note) {
    A.app.openModal(
      '<div class="modal-head"><h3>🔒 Lock note with password</h3><button class="icon-btn modal-x" type="button">×</button></div>' +
      '<div class="modal-body">' +
        '<p class="form-hint">The note body and all attributes are encrypted with <b>AES-256-GCM</b>; the key is derived from your password with PBKDF2-SHA256 (210 000 iterations, random salt). Only the title, type and tags stay readable. There is no password recovery.</p>' +
        '<label class="field"><span class="field-label">Password (min ' + A.NoteLock.MIN_PASSWORD + ' characters)</span><input id="lm-pass" class="input autofocus" type="password" autocomplete="new-password"></label>' +
        '<label class="field"><span class="field-label">Repeat password</span><input id="lm-pass2" class="input" type="password" autocomplete="new-password"></label>' +
        '<label class="field"><span class="field-label">Hint (optional, stored in plain text)</span><input id="lm-hint" class="input" type="text" maxlength="120" autocomplete="off" placeholder="e.g. usual vault phrase"></label>' +
        '<div id="lm-msg" class="lock-msg"></div>' +
        '<div class="modal-foot"><button type="button" class="btn modal-cancel">Cancel</button><button type="button" class="btn primary" id="lm-go">🔒 Encrypt &amp; lock</button></div>' +
      '</div>',
      (m) => {
        const p1 = m.querySelector('#lm-pass');
        const p2 = m.querySelector('#lm-pass2');
        const hint = m.querySelector('#lm-hint');
        const msg = m.querySelector('#lm-msg');
        const go = m.querySelector('#lm-go');
        const run = async () => {
          msg.textContent = '';
          msg.className = 'lock-msg';
          if (p1.value.length < A.NoteLock.MIN_PASSWORD) {
            msg.textContent = 'Password must be at least ' + A.NoteLock.MIN_PASSWORD + ' characters';
            msg.className = 'lock-msg error';
            p1.focus();
            return;
          }
          if (p1.value !== p2.value) {
            msg.textContent = 'Passwords do not match';
            msg.className = 'lock-msg error';
            p2.focus();
            return;
          }
          go.disabled = true;
          go.textContent = 'Encrypting…';
          try {
            await A.NoteLock.lockNote(note, p1.value, hint.value.trim());
            note.tags = A.vaultUtil.sanitizeTags((note.tags || []).concat(['locked']));
            V().scheduleSave(note);
            await V().flush();
            A.NoteLock.relock(note.id);
            A.app.closeModal();
            Ed.render();
            A.app.refreshSidebar();
            A.app.toast('Note locked with password');
          } catch (err) {
            go.disabled = false;
            go.textContent = '🔒 Encrypt & lock';
            msg.textContent = (err && err.message) || 'Could not lock note';
            msg.className = 'lock-msg error';
          }
        };
        go.addEventListener('click', run);
        m.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
        setTimeout(() => { try { p1.focus(); } catch (err) { /* ignore */ } }, 40);
      }
    );
  }

  Ed.render = function () {
    const note = Ed.note;
    const area = q('#note-area');
    if (!note || !area) return;
    clearTimeout(Ed.contextTimer);

    if (A.NoteLock && A.NoteLock.isLocked(note)) {
      if (A.NoteLock.isUnlocked(note.id)) renderUnlocked(note);
      else renderLocked(note);
      return;
    }

    const meta = A.osint.typeMeta(note.type);
    const geoVisible = A.osint.GEO_TYPES.has(note.type) || hasCoords(note);

    area.innerHTML =
      '<div class="note-wrap">' +
        '<div class="note-topline">' +
          '<div class="note-file" title="Vault file">📄 <span id="ed-file-name">' + esc(note.file) + '</span></div>' +
          '<div class="note-top-actions">' +
            '<span id="ed-save" class="save-state saved"></span>' +
            '<button class="btn small" id="ed-lock" title="Encrypt this note with a password">🔒 Lock</button>' +
            '<button class="btn small" id="ed-export" title="Download this note as Markdown">⤓ .md</button>' +
            '<button class="btn small danger" id="ed-delete" title="Delete note">Delete</button>' +
          '</div>' +
        '</div>' +

        '<div class="note-title-row">' +
          '<span class="title-icon" id="ed-title-icon" style="border-color:' + meta.color + ';color:' + meta.color + '">' + meta.icon + '</span>' +
          '<input id="ed-title" class="ed-title" type="text" value="' + esc(note.title) + '" placeholder="Title / indicator…" spellcheck="false" autocomplete="off">' +
        '</div>' +

        '<div class="ed-meta-grid">' +
          '<label class="field"><span class="field-label">Type</span><select id="ed-type" class="input">' + A.osint.typeOptionsHtml(note.type) + '</select></label>' +
          '<label class="field"><span class="field-label">Tags</span><input id="ed-tags" class="input" type="text" value="' + esc(note.tags.join(', ')) + '" placeholder="case/demo, priority" autocomplete="off"></label>' +
          '<label class="field"><span class="field-label">Aliases</span><input id="ed-aliases" class="input" type="text" value="' + esc(note.aliases.join(', ')) + '" placeholder="comma separated" autocomplete="off"></label>' +
        '</div>' +

        '<div class="ed-section">' +
          '<div class="ed-section-head"><span class="field-label">Attributes</span><span class="hint">facts about this entity</span></div>' +
          '<div id="ed-attrs" class="ed-attrs">' + attrRows(note) + '</div>' +
          '<div class="ed-attr-add">' +
            '<input id="ed-attr-key" class="input" placeholder="new field" list="ed-attr-suggest" autocomplete="off" spellcheck="false">' +
            '<datalist id="ed-attr-suggest"></datalist>' +
            '<input id="ed-attr-val" class="input" placeholder="value" autocomplete="off" spellcheck="false">' +
            '<button class="btn small" id="ed-attr-add-btn" type="button">＋ Add</button>' +
          '</div>' +
          '<div id="ed-attr-suggestions" class="suggest-chips"></div>' +
        '</div>' +

        '<div id="ed-geo-wrap" class="ed-section ed-geo' + (geoVisible ? '' : ' hidden') + '">' +
          '<div class="ed-section-head"><span class="field-label">Coordinates</span><span class="hint">pin this note on the map</span></div>' +
          '<div class="geo-row">' +
            '<label class="field geo-field"><span class="field-label">Latitude</span><input id="ed-lat" class="input" type="number" step="any" min="-90" max="90" placeholder="e.g. 52.5200" value="' + (note.lat != null ? esc(note.lat) : '') + '"></label>' +
            '<label class="field geo-field"><span class="field-label">Longitude</span><input id="ed-lng" class="input" type="number" step="any" min="-180" max="180" placeholder="e.g. 13.4050" value="' + (note.lng != null ? esc(note.lng) : '') + '"></label>' +
            '<div class="geo-actions">' +
              '<button class="btn small primary" id="ed-geo-map" type="button" title="Show this pin on the map">🗺️ Show on map</button>' +
              '<a class="btn small" id="ed-geo-osm" target="_blank" rel="noopener noreferrer" title="Open in OpenStreetMap">OSM ↗</a>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<button id="ed-geo-toggle" class="link-btn" type="button">' + (geoVisible ? 'Hide coordinates' : '＋ Add coordinates (pin on map)') + '</button>' +

        '<div class="ed-body-wrap">' +
          '<div class="ed-body-bar">' +
            '<div class="seg" id="ed-mode-seg">' +
              '<button type="button" data-mode="edit" class="active">✎ Edit</button>' +
              '<button type="button" data-mode="preview">👁 Preview</button>' +
            '</div>' +
            '<div class="ed-body-tools">' +
              '<button class="btn small" id="ed-insert-link" type="button">🔗 Insert link</button>' +
              '<button class="btn small" id="ed-extract" type="button" title="Find emails, phones, IPs, domains, URLs and wallets in this note">⚡ Extract indicators</button>' +
            '</div>' +
            '<div class="ed-words" id="ed-words"></div>' +
          '</div>' +
          '<textarea id="ed-body" class="ed-body" spellcheck="false" placeholder="Write Markdown here…&#10;Link entities with [[Title]] or [[Title|relation]]."></textarea>' +
          '<div id="ed-preview" class="ed-preview md hidden"></div>' +
        '</div>' +
      '</div>';

    paintSaveStatus();

    /* ----- title ----- */
    const titleInput = q('#ed-title');
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); titleInput.blur(); }
      else if (e.key === 'Escape') { titleInput.value = note.title; titleInput.blur(); }
    });
    titleInput.addEventListener('change', async () => {
      const target = titleInput.value.trim();
      const oldTitle = note.title;
      if (!target || target === oldTitle) { titleInput.value = oldTitle; return; }
      const oldBody = note.body;
      const oldFile = note.file;
      try {
        await V().renameNote(note, target);
        titleInput.value = note.title;
        const fn = q('#ed-file-name');
        if (fn) fn.textContent = note.file;
        const ta = q('#ed-body');
        if (ta && note.body !== oldBody) ta.value = note.body;
        if (Ed.preview) renderPreview();
        renderContext(note);
        A.app.refreshSidebar();
        let msg = oldFile !== note.file ? 'Renamed to "' + U.clip(note.title, 34) + '"' : 'Title updated';
        if (note.body !== oldBody) msg += ' · links updated';
        A.app.toast(msg);
      } catch (err) {
        A.app.toast((err && err.message) || 'Rename failed', 'error', 4500);
        titleInput.value = note.title;
      }
    });

    /* ----- meta fields ----- */
    const typeSel = q('#ed-type');
    typeSel.addEventListener('change', () => {
      note.type = typeSel.value;
      save(note);
      Ed.render();
      A.app.refreshSidebar();
    });
    const tagsInput = q('#ed-tags');
    tagsInput.addEventListener('change', () => {
      note.tags = A.vaultUtil.sanitizeTags(U.parseList(tagsInput.value));
      tagsInput.value = note.tags.join(', ');
      save(note);
      A.app.refreshSidebar();
      scheduleContextRefresh(120);
    });
    const aliasesInput = q('#ed-aliases');
    aliasesInput.addEventListener('change', () => {
      note.aliases = A.vaultUtil.sanitizeAliases(U.parseList(aliasesInput.value));
      aliasesInput.value = note.aliases.join(', ');
      save(note);
      A.app.refreshSidebar();
      scheduleContextRefresh(120);
    });

    /* ----- attributes ----- */
    bindAttrs(note);
    const addAttr = () => {
      const keyIn = q('#ed-attr-key'), valIn = q('#ed-attr-val');
      const k = A.osint.sanitizeAttrKey(keyIn.value);
      if (!k) { A.app.toast('Enter a field name first', 'error'); keyIn.focus(); return; }
      if (Object.prototype.hasOwnProperty.call(note.attrs, k)) { A.app.toast('Field "' + k + '" already exists', 'error'); keyIn.focus(); return; }
      note.attrs[k] = valIn.value;
      save(note);
      keyIn.value = '';
      valIn.value = '';
      const attrsEl = q('#ed-attrs');
      attrsEl.innerHTML = attrRows(note);
      bindAttrs(note);
      const rows = qa('.attr-row', attrsEl);
      if (rows.length) { const vi = q('.attr-val', rows[rows.length - 1]); if (vi) vi.focus(); }
      scheduleContextRefresh(150);
      A.app.refreshSidebar();
    };
    q('#ed-attr-add-btn').addEventListener('click', addAttr);
    [q('#ed-attr-key'), q('#ed-attr-val')].forEach((inp) => {
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addAttr(); } });
    });

    /* ----- geo ----- */
    const geoWrap = q('#ed-geo-wrap');
    const geoBtn = q('#ed-geo-toggle');
    const latIn = q('#ed-lat'), lngIn = q('#ed-lng');
    const updateGeoLinks = () => {
      const has = hasCoords(note);
      const osm = q('#ed-geo-osm');
      if (osm) {
        if (has) { osm.href = 'https://www.openstreetmap.org/?mlat=' + note.lat + '&mlon=' + note.lng + '#map=15/' + note.lat + '/' + note.lng; osm.classList.remove('disabled'); }
        else { osm.removeAttribute('href'); osm.classList.add('disabled'); }
      }
      const mapBtn = q('#ed-geo-map');
      if (mapBtn) mapBtn.disabled = !has;
    };
    const applyGeo = () => {
      const latRaw = latIn.value.trim(), lngRaw = lngIn.value.trim();
      let lat = latRaw === '' ? null : Number(latRaw);
      let lng = lngRaw === '' ? null : Number(lngRaw);
      if (lat !== null && (!isFinite(lat) || lat < -90 || lat > 90)) {
        A.app.toast('Latitude must be a number between -90 and 90', 'error');
        lat = note.lat != null ? note.lat : null;
        latIn.value = lat != null ? lat : '';
      }
      if (lng !== null && (!isFinite(lng) || lng < -180 || lng > 180)) {
        A.app.toast('Longitude must be a number between -180 and 180', 'error');
        lng = note.lng != null ? note.lng : null;
        lngIn.value = lng != null ? lng : '';
      }
      note.lat = lat;
      note.lng = lng;
      save(note);
      updateGeoLinks();
    };
    latIn.addEventListener('change', applyGeo);
    lngIn.addEventListener('change', applyGeo);
    updateGeoLinks();
    q('#ed-geo-map').addEventListener('click', () => {
      applyGeo();
      if (hasCoords(note)) A.app.showNoteOnMap(note);
      else A.app.toast('Enter both latitude and longitude first', 'error');
    });
    q('#ed-geo-osm').addEventListener('click', (e) => { if (!hasCoords(note)) e.preventDefault(); });
    geoBtn.addEventListener('click', () => {
      const nowHidden = geoWrap.classList.toggle('hidden');
      geoBtn.textContent = nowHidden ? '＋ Add coordinates (pin on map)' : 'Hide coordinates';
      if (!nowHidden) {
        const target = note.lat == null ? latIn : (note.lng == null ? lngIn : latIn);
        target.focus();
      }
    });

    /* ----- body ----- */
    const ta = q('#ed-body');
    const previewEl = q('#ed-preview');
    const wordsEl = q('#ed-words');
    ta.value = note.body || '';
    const updateWords = () => {
      const b = note.body || '';
      const wc = b.trim() ? b.trim().split(/\s+/).length : 0;
      if (wordsEl) wordsEl.textContent = wc + ' word' + (wc === 1 ? '' : 's') + ' · ' + b.length + ' chars';
    };
    ta.addEventListener('input', () => {
      note.body = ta.value;
      save(note);
      updateWords();
      scheduleContextRefresh(700);
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(en);
        ta.selectionStart = ta.selectionEnd = s + 2;
        note.body = ta.value;
        save(note);
        updateWords();
      }
    });

    function renderPreview() {
      previewEl.innerHTML = A.md.render(note.body, (t) => V().resolve(t));
    }
    function setMode(mode) {
      Ed.preview = mode === 'preview';
      qa('#ed-mode-seg button', area).forEach((b) => b.classList.toggle('active', b.getAttribute('data-mode') === mode));
      if (Ed.preview) {
        renderPreview();
        previewEl.classList.remove('hidden');
        ta.classList.add('hidden');
      } else {
        previewEl.classList.add('hidden');
        ta.classList.remove('hidden');
      }
    }
    qa('#ed-mode-seg button', area).forEach((b) => b.addEventListener('click', () => setMode(b.getAttribute('data-mode'))));
    previewEl.addEventListener('click', (e) => {
      const a = e.target.closest('a.wikilink');
      if (!a) return;
      e.preventDefault();
      const target = a.getAttribute('data-target');
      const hit = V().resolve(target);
      if (hit) A.app.openNote(hit.id);
      else A.app.openCreateModal({ title: target, type: A.osint.guessType(target) });
    });

    q('#ed-insert-link').addEventListener('click', () => {
      if (Ed.preview) setMode('edit');
      openLinkPicker();
    });
    q('#ed-extract').addEventListener('click', () => {
      applyGeo();
      A.app.openExtractModal(note);
    });

    /* ----- header actions ----- */
    q('#ed-lock').addEventListener('click', () => openLockModal(note));
    q('#ed-export').addEventListener('click', () => {
      U.download(note.file, A.vaultUtil.serializeNote(note), 'text/markdown');
      A.app.toast('Exported ' + note.file);
    });
    q('#ed-delete').addEventListener('click', () => A.app.requestDelete(note));

    updateWords();
    setMode(Ed.preview ? 'preview' : 'edit');
    renderContext(note);
  };

  /* ---------------- link picker modal ---------------- */
  function openLinkPicker() {
    const note = Ed.note;
    const ta = q('#ed-body');
    if (!note || !ta) return;
    const selStart = ta.selectionStart, selEnd = ta.selectionEnd;
    const notes = V().notes.slice().sort((a, b) => a.title.localeCompare(b.title));

    A.app.openModal(
      '<div class="modal-head"><h3>🔗 Insert wiki link</h3><button class="icon-btn modal-x" type="button">×</button></div>' +
      '<div class="modal-body">' +
        '<input id="lp-q" class="input autofocus" placeholder="Filter notes or type a new title…" autocomplete="off" spellcheck="false" data-select="false">' +
        '<div id="lp-list" class="lp-list"></div>' +
        '<div class="modal-foot lp-foot"><span class="hint" id="lp-hint"></span><button type="button" class="btn modal-cancel">Cancel</button></div>' +
      '</div>',
      (modal) => {
        const qInput = modal.querySelector('#lp-q');
        const list = modal.querySelector('#lp-list');
        const hint = modal.querySelector('#lp-hint');
        let activeIdx = 0;
        let current = [];

        const insert = (targetTitle) => {
          A.app.closeModal();
          if (!document.body.contains(ta)) return;
          const text = '[[' + targetTitle + ']]';
          ta.value = ta.value.slice(0, selStart) + text + ta.value.slice(selEnd);
          const pos = selStart + text.length;
          ta.focus();
          ta.selectionStart = ta.selectionEnd = pos;
          Ed.note.body = ta.value;
          save(Ed.note);
          const wordsEl = q('#ed-words');
          if (wordsEl) {
            const b = Ed.note.body || '';
            const wc = b.trim() ? b.trim().split(/\s+/).length : 0;
            wordsEl.textContent = wc + ' word' + (wc === 1 ? '' : 's') + ' · ' + b.length + ' chars';
          }
          scheduleContextRefresh(250);
        };

        const createAndInsert = async (title) => {
          try {
            const created = await V().createNote({ title, type: A.osint.guessType(title) });
            A.app.refreshSidebar();
            insert(created.title);
            A.app.toast('Created "' + U.clip(created.title, 34) + '" and linked it');
          } catch (err) {
            A.app.toast((err && err.message) || 'Could not create note', 'error');
          }
        };

        const render = () => {
          const query = qInput.value.trim();
          const lower = query.toLowerCase();
          const matches = notes.filter((n) => !lower ||
            n.title.toLowerCase().includes(lower) ||
            (n.aliases || []).some((x) => x.toLowerCase().includes(lower)));
          const exact = matches.find((n) => n.title.toLowerCase() === lower);
          current = matches.slice(0, 40).map((n) => ({ kind: 'note', note: n }));
          if (query && !exact) current.push({ kind: 'create', title: query });
          if (activeIdx >= current.length) activeIdx = Math.max(0, current.length - 1);
          if (!current.length) {
            list.innerHTML = '<div class="lp-empty">Type a title to create a new note.</div>';
            hint.textContent = '';
            return;
          }
          list.innerHTML = current.map((it, i) => {
            if (it.kind === 'create') {
              const tMeta = A.osint.typeMeta(A.osint.guessType(it.title));
              return '<button type="button" class="lp-item create' + (i === activeIdx ? ' active' : '') + '" data-i="' + i + '">' +
                '<span class="ci-ic">＋</span><span class="lp-main"><span class="lp-title">Create “' + esc(it.title) + '”</span>' +
                '<span class="lp-sub">' + tMeta.icon + ' ' + esc(tMeta.label) + ' · new note</span></span></button>';
            }
            const m = A.osint.typeMeta(it.note.type);
            return '<button type="button" class="lp-item' + (i === activeIdx ? ' active' : '') + '" data-i="' + i + '">' +
              '<span class="ci-ic" style="border-color:' + m.color + '">' + m.icon + '</span>' +
              '<span class="lp-main"><span class="lp-title">' + esc(it.note.title) + '</span>' +
              '<span class="lp-sub">' + esc(m.label) + (it.note.tags.length ? ' · #' + esc(it.note.tags[0]) : '') + '</span></span></button>';
          }).join('');
          const activeEl = list.querySelector('.lp-item.active');
          if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
          hint.textContent = current.length + ' match' + (current.length === 1 ? '' : 'es') + ' · Enter to insert';
        };

        const choose = (idx) => {
          const it = current[idx];
          if (!it) return;
          if (it.kind === 'create') createAndInsert(it.title);
          else insert(it.note.title);
        };

        qInput.addEventListener('input', () => { activeIdx = 0; render(); });
        qInput.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(current.length - 1, activeIdx + 1); render(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); render(); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(activeIdx); }
        });
        list.addEventListener('mousedown', (e) => {
          const it = e.target.closest('.lp-item');
          if (!it) return;
          e.preventDefault();
          choose(Number(it.getAttribute('data-i')));
        });
        render();
      }
    );
  }

  /* ---------------- open note ---------------- */
  Ed.open = function (note) {
    Ed.note = note;
    Ed.preview = false;
    clearTimeout(Ed.contextTimer);
    Ed.render();
    const area = q('#note-area');
    if (area) area.scrollTop = 0;
  };

  Ed.current = function () { return Ed.note; };

  A.Editor = Ed;
})();
