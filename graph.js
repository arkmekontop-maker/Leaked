/* LeakedWiki.site — force-directed graph view (vanilla canvas, no dependencies) */
(function () {
  'use strict';
  const A = window.Atlas;
  const TAU = Math.PI * 2;

  function hexToRgba(hex, alpha) {
    const h = String(hex || '#ff5c6c').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
    const r = parseInt(full.slice(0, 2), 16), g = parseInt(full.slice(2, 4), 16), b = parseInt(full.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  class GraphView {
    constructor(root, opts) {
      this.root = root;
      this.opts = opts || {};
      this.canvas = root.querySelector('canvas');
      this.ctx = this.canvas.getContext('2d');
      this.emptyEl = root.querySelector('.graph-empty');
      this.legendEl = root.querySelector('.graph-legend');
      this.searchEl = root.querySelector('.graph-search');
      this.statsEl = root.querySelector('.graph-stats');
      this.tipEl = root.querySelector('.graph-tip');

      this.nodes = [];
      this.pairs = [];
      this.nodeById = new Map();
      this.hiddenTypes = new Set();
      this.search = '';
      this.transform = { x: 0, y: 0, k: 1 };
      this.hasFit = false;
      this.hoverId = null;
      this.drag = null;
      this.pan = null;
      this.activeId = null;
      this.width = 0;
      this.height = 0;
      this.dpr = 1;

      this._loop = this._loop.bind(this);
      this._bind();
      this._resize();
    }

    _bind() {
      const canvas = this.canvas;
      canvas.addEventListener('pointerdown', (e) => this._onDown(e));
      canvas.addEventListener('pointermove', (e) => this._onMove(e));
      canvas.addEventListener('pointerup', (e) => this._onUp(e));
      canvas.addEventListener('pointercancel', (e) => this._onUp(e));
      canvas.addEventListener('pointerleave', () => {
        if (!this.drag && !this.pan && this.hoverId) { this.hoverId = null; this.canvas.style.cursor = 'default'; this.draw(); }
      });
      canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

      if (this.searchEl) {
        this.searchEl.addEventListener('input', () => {
          this.search = this.searchEl.value.trim().toLowerCase();
          this.draw();
        });
      }
      if (this.legendEl) {
        this.legendEl.addEventListener('click', (e) => {
          const chip = e.target.closest('[data-type]');
          if (!chip) return;
          const type = chip.getAttribute('data-type');
          if (this.hiddenTypes.has(type)) this.hiddenTypes.delete(type);
          else this.hiddenTypes.add(type);
          chip.classList.toggle('off', this.hiddenTypes.has(type));
          this.runTicks(120);
          this.draw();
        });
      }
      this.root.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-graph-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-graph-action');
        if (action === 'fit') this.fit();
        else if (action === 'relayout') this.relayout();
        else if (action === 'png') this.exportPNG();
      });
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(() => { this._resize(); });
        this._ro.observe(this.root);
      } else {
        window.addEventListener('resize', () => this._resize());
      }
    }

    _resize() {
      const w = this.root.clientWidth;
      const h = this.root.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (w === this.width && h === this.height && dpr === this.dpr) return;
      this.width = w; this.height = h; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.draw();
    }

    setActive(id) {
      if (this.activeId === id) return;
      this.activeId = id;
      this.draw();
    }

    setData(data) {
      const notes = (data && data.notes) || [];
      const edges = (data && data.edges) || [];
      const prev = new Map(this.nodes.map((n) => [n.id, n]));
      const hadNodes = this.nodes.length > 0;

      const nodes = [];
      const byId = new Map();
      const degree = new Map();
      const addNode = (node) => {
        if (byId.has(node.id)) return byId.get(node.id);
        const old = prev.get(node.id);
        if (old) { node.x = old.x; node.y = old.y; node.vx = 0; node.vy = 0; }
        nodes.push(node);
        byId.set(node.id, node);
        return node;
      };

      for (const note of notes) {
        const meta = A.osint.typeMeta(note.type);
        addNode({
          id: note.id, title: note.title, type: note.type, icon: meta.icon, color: meta.color,
          unresolved: false, degree: 0, r: 12, x: 0, y: 0, vx: 0, vy: 0
        });
      }
      for (const edge of edges) {
        if (!byId.has(edge.source) && !byId.has(edge.target)) continue;
        if (!byId.has(edge.target)) {
          addNode({
            id: edge.target, title: edge.targetTitle || 'Missing note', type: 'unresolved', icon: '?', color: '#9a7b83',
            unresolved: true, degree: 0, r: 9, x: 0, y: 0, vx: 0, vy: 0
          });
        }
        if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
        if (edge.source === edge.target) continue;
        degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
        degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
      }

      // Place brand new nodes around the origin using a deterministic spiral
      const fresh = nodes.filter((n) => !prev.has(n.id));
      fresh.forEach((n, i) => {
        const rng = A.util.mulberry32(A.util.hashSeed(n.id));
        const angle = i * 2.399963 + rng() * 0.6;
        const radius = 70 + 34 * Math.sqrt(i + 1) + rng() * 30;
        n.x = Math.cos(angle) * radius;
        n.y = Math.sin(angle) * radius;
      });

      // Unique pairs for physics / drawing
      const pairMap = new Map();
      for (const edge of edges) {
        const a = byId.get(edge.source), b = byId.get(edge.target);
        if (!a || !b || a === b) continue;
        const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        let pair = pairMap.get(key);
        if (!pair) { pair = { a, b, label: '', count: 0 }; pairMap.set(key, pair); }
        pair.count++;
        if (!pair.label && edge.label) pair.label = edge.label;
      }
      this.pairs = Array.from(pairMap.values());

      for (const n of nodes) {
        const d = degree.get(n.id) || 0;
        n.degree = d;
        n.r = n.unresolved ? 9 : 11 + Math.min(9, Math.sqrt(d) * 3.2);
      }

      this.nodes = nodes;
      this.nodeById = byId;

      if (!hadNodes && nodes.length) {
        this.transform = { x: 0, y: 0, k: 1 };
        this.runTicks(340);
        this.hasFit = true;
        this.fit();
      } else {
        if (fresh.length) this.runTicks(140);
        this.draw();
      }
      this._renderLegend();
      this._updateStats();
      if (this.emptyEl) this.emptyEl.classList.toggle('hidden', nodes.length > 0);
    }

    _renderLegend() {
      if (!this.legendEl) return;
      const counts = new Map();
      for (const n of this.nodes) counts.set(n.type, (counts.get(n.type) || 0) + 1);
      const order = Object.keys(A.osint.TYPES).concat(['unresolved']);
      let html = '';
      for (const type of order) {
        if (!counts.has(type)) continue;
        const meta = type === 'unresolved' ? { label: 'Unresolved', color: '#9a7b83' } : A.osint.TYPES[type];
        const off = this.hiddenTypes.has(type) ? ' off' : '';
        html += '<button class="legend-chip' + off + '" data-type="' + type + '" title="Show / hide ' + A.util.esc(meta.label) + '"><span class="dot" style="background:' + meta.color + '"></span>' + A.util.esc(meta.label) + ' <b>' + counts.get(type) + '</b></button>';
      }
      this.legendEl.innerHTML = html;
    }

    _updateStats() {
      if (!this.statsEl) return;
      const unresolved = this.nodes.filter((n) => n.unresolved).length;
      this.statsEl.textContent = this.nodes.length + ' nodes · ' + this.pairs.length + ' links' + (unresolved ? ' · ' + unresolved + ' unresolved' : '');
    }

    isVisible(n) { return !this.hiddenTypes.has(n.type); }

    visiblePairs() {
      return this.pairs.filter((p) => this.isVisible(p.a) && this.isVisible(p.b));
    }

    runTicks(count) {
      const nodes = this.nodes;
      const pairs = this.pairs;
      if (nodes.length < 2) return;
      for (let tick = 0; tick < count; tick++) {
        for (const n of nodes) { n.fx = 0; n.fy = 0; }
        // Pairwise repulsion + collision
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (!this.isVisible(a)) continue;
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            if (!this.isVisible(b)) continue;
            let dx = b.x - a.x, dy = b.y - a.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 0.01) { dx = (Math.random() - 0.5) * 0.2; dy = (Math.random() - 0.5) * 0.2; d2 = dx * dx + dy * dy + 0.01; }
            const d = Math.sqrt(d2);
            let f = Math.min(6, 6200 / d2);
            const minD = a.r + b.r + 16;
            if (d < minD) f += (minD - d) * 0.16;
            const fx = (dx / d) * f, fy = (dy / d) * f;
            a.fx -= fx; a.fy -= fy;
            b.fx += fx; b.fy += fy;
          }
        }
        // Springs
        for (const p of pairs) {
          if (!this.isVisible(p.a) || !this.isVisible(p.b)) continue;
          const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
          const rest = 118 + Math.min(60, (p.a.r + p.b.r) * 1.6);
          const strength = 0.013 / Math.sqrt(1 + (p.count - 1) * 0.35);
          const f = (d - rest) * strength;
          const fx = (dx / d) * f, fy = (dy / d) * f;
          p.a.fx += fx; p.a.fy += fy;
          p.b.fx -= fx; p.b.fy -= fy;
        }
        // Gravity + integration
        for (const n of nodes) {
          if (!this.isVisible(n)) continue;
          n.fx += -n.x * 0.0024;
          n.fy += -n.y * 0.0024;
          n.vx = (n.vx + n.fx) * 0.84;
          n.vy = (n.vy + n.fy) * 0.84;
          const sp = Math.sqrt(n.vx * n.vx + n.vy * n.vy);
          if (sp > 12) { n.vx = (n.vx / sp) * 12; n.vy = (n.vy / sp) * 12; }
          n.x += n.vx;
          n.y += n.vy;
        }
      }
    }

    fit() {
      const vis = this.nodes.filter((n) => this.isVisible(n));
      if (!vis.length || !this.width || !this.height) { this.draw(); return; }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of vis) {
        minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
      }
      const bw = Math.max(60, maxX - minX), bh = Math.max(60, maxY - minY);
      // Leave room for the toolbar / stats at the top and the legend / hint at the bottom
      const padX = 104, padTop = 88, padBottom = 140;
      const availW = Math.max(160, this.width - padX * 2);
      const availH = Math.max(120, this.height - padTop - padBottom);
      const k = A.util.clamp(Math.min(availW / bw, availH / bh), 0.12, 2.2);
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      this.transform = { k, x: this.width / 2 - cx * k, y: padTop + availH / 2 - cy * k };
      this.draw();
    }

    relayout() {
      for (const n of this.nodes) {
        const rng = A.util.mulberry32(A.util.hashSeed(n.id + ':' + Date.now()));
        n.x = (rng() - 0.5) * 420;
        n.y = (rng() - 0.5) * 320;
        n.vx = 0; n.vy = 0;
      }
      this.runTicks(340);
      this.fit();
    }

    toScreen(n) { return [n.x * this.transform.k + this.transform.x, n.y * this.transform.k + this.transform.y]; }
    toWorld(sx, sy) { return { x: (sx - this.transform.x) / this.transform.k, y: (sy - this.transform.y) / this.transform.k }; }

    hitTest(sx, sy) {
      const k = this.transform.k;
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const n = this.nodes[i];
        if (!this.isVisible(n)) continue;
        const [nx, ny] = this.toScreen(n);
        const r = Math.max(11, n.r * A.util.clamp(k, 0.75, 1.35)) + 5;
        const dx = sx - nx, dy = sy - ny;
        if (dx * dx + dy * dy <= r * r) return n;
      }
      return null;
    }

    _localPoint(e) {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    _onDown(e) {
      if (e.button !== 0) return;
      const p = this._localPoint(e);
      const node = this.hitTest(p.x, p.y);
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (node) {
        const w = this.toWorld(p.x, p.y);
        this.drag = { node, offX: w.x - node.x, offY: w.y - node.y, startX: p.x, startY: p.y, moved: false };
      } else {
        this.pan = { startX: p.x, startY: p.y, tx: this.transform.x, ty: this.transform.y, moved: false };
      }
    }

    _onMove(e) {
      const p = this._localPoint(e);
      if (this.drag) {
        const d = this.drag;
        if (!d.moved && Math.hypot(p.x - d.startX, p.y - d.startY) > 4) d.moved = true;
        if (d.moved) {
          const w = this.toWorld(p.x, p.y);
          d.node.x = w.x - d.offX;
          d.node.y = w.y - d.offY;
          d.node.vx = 0; d.node.vy = 0;
          this.canvas.style.cursor = 'grabbing';
          this.draw();
        }
        return;
      }
      if (this.pan) {
        const pn = this.pan;
        const dx = p.x - pn.startX, dy = p.y - pn.startY;
        if (!pn.moved && Math.hypot(dx, dy) > 3) pn.moved = true;
        if (pn.moved) {
          this.transform.x = pn.tx + dx;
          this.transform.y = pn.ty + dy;
          this.canvas.style.cursor = 'grabbing';
          this.draw();
        }
        return;
      }
      const node = this.hitTest(p.x, p.y);
      const id = node ? node.id : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.canvas.style.cursor = id ? 'pointer' : 'default';
        this.draw();
      }
    }

    _onUp(e) {
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (this.drag) {
        const d = this.drag;
        this.drag = null;
        this.canvas.style.cursor = 'default';
        if (!d.moved) {
          if (d.node.unresolved) {
            if (typeof this.opts.onCreateUnresolved === 'function') this.opts.onCreateUnresolved(d.node.title);
          } else if (typeof this.opts.onOpen === 'function') {
            this.opts.onOpen(d.node.id);
          }
        } else {
          this.runTicks(80);
          this.draw();
        }
        return;
      }
      if (this.pan) {
        this.pan = null;
        this.canvas.style.cursor = 'default';
      }
    }

    _onWheel(e) {
      e.preventDefault();
      const p = this._localPoint(e);
      const t = this.transform;
      const factor = Math.exp(-e.deltaY * 0.0013);
      const k2 = A.util.clamp(t.k * factor, 0.08, 5);
      const wx = (p.x - t.x) / t.k, wy = (p.y - t.y) / t.k;
      t.k = k2;
      t.x = p.x - wx * k2;
      t.y = p.y - wy * k2;
      this.draw();
    }

    _loop() {
      this.draw();
      this.raf = null;
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx || !this.width || !this.height) return;
      const w = this.width, h = this.height, dpr = this.dpr, k = this.transform.k;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const vis = this.nodes.filter((n) => this.isVisible(n));
      const visSet = new Set(vis.map((n) => n.id));
      const pairs = this.pairs.filter((p) => visSet.has(p.a.id) && visSet.has(p.b.id));

      const hover = this.hoverId ? this.nodeById.get(this.hoverId) : null;
      const searchHits = new Set();
      if (this.search) {
        for (const n of vis) if (n.title.toLowerCase().includes(this.search)) searchHits.add(n.id);
      }
      const focusIds = new Set();
      const focusEdges = new Set();
      if (hover) {
        focusIds.add(hover.id);
        for (const p of pairs) {
          if (p.a.id === hover.id) { focusIds.add(p.b.id); focusEdges.add(p); }
          if (p.b.id === hover.id) { focusIds.add(p.a.id); focusEdges.add(p); }
        }
      } else if (searchHits.size) {
        for (const id of searchHits) focusIds.add(id);
        for (const p of pairs) {
          if (searchHits.has(p.a.id) || searchHits.has(p.b.id)) focusEdges.add(p);
        }
      }
      const hasFocus = !!hover || searchHits.size > 0;

      // Edges
      for (const p of pairs) {
        const [ax, ay] = this.toScreen(p.a);
        const [bx, by] = this.toScreen(p.b);
        const isFocus = focusEdges.has(p);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        if (isFocus) {
          ctx.strokeStyle = p.a.unresolved || p.b.unresolved ? '#9a7b83' : (hover ? hover.color : '#ff7a8b');
          ctx.globalAlpha = 0.7;
          ctx.lineWidth = 1.8;
        } else {
          ctx.strokeStyle = '#ff9aa5';
          ctx.globalAlpha = hasFocus ? 0.06 : 0.2;
          ctx.lineWidth = 1.15;
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Edge relation labels (only on focus, to avoid clutter)
      if (focusEdges.size && focusEdges.size <= 24) {
        ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const p of focusEdges) {
          if (!p.label) continue;
          const [ax, ay] = this.toScreen(p.a);
          const [bx, by] = this.toScreen(p.b);
          const mx = (ax + bx) / 2, my = (ay + by) / 2;
          const text = A.util.clip(p.label, 22);
          const tw = ctx.measureText(text).width;
          ctx.fillStyle = 'rgba(10,4,6,0.94)';
          const rw = tw + 14, rh = 18;
          this._roundRect(mx - rw / 2, my - rh / 2, rw, rh, 9);
          ctx.fill();
          ctx.strokeStyle = hexToRgba(hover ? hover.color : '#ff7a8b', 0.55);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#ffe3e7';
          ctx.fillText(text, mx, my + 0.5);
        }
      }

      // Nodes
      const showAllLabels = vis.length <= 16 || k >= 0.82;
      for (const n of vis) {
        const [sx, sy] = this.toScreen(n);
        const r = n.r * A.util.clamp(k, 0.78, 1.35);
        const dim = hasFocus && !focusIds.has(n.id) && n.id !== this.activeId;
        ctx.globalAlpha = dim ? 0.16 : 1;

        if (focusIds.has(n.id) && hasFocus) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 6, 0, TAU);
          ctx.fillStyle = hexToRgba(n.unresolved ? '#9a7b83' : n.color, 0.2);
          ctx.fill();
        }
        if (n.id === this.activeId) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 4.5, 0, TAU);
          ctx.strokeStyle = hexToRgba(n.unresolved ? '#ffb3bd' : n.color, 0.9);
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, TAU);
        ctx.fillStyle = '#0c0608';
        ctx.fill();
        if (n.unresolved) {
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = '#7c8aa0';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = n.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.font = Math.round(r * 1.16) + 'px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#e2e8f0';
        if (!n.unresolved) ctx.filter = 'grayscale(1) brightness(1.55)';
        ctx.fillText(n.unresolved ? '?' : n.icon, sx, sy + (n.unresolved ? 0.5 : 1));
        ctx.filter = 'none';

        const showLabel = showAllLabels || focusIds.has(n.id) || n.id === this.activeId;
        if (showLabel) {
          const label = A.util.clip(n.title, 28);
          ctx.font = (focusIds.has(n.id) || n.id === this.activeId ? '600 ' : '') + '12px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.lineWidth = 3.5;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(6,2,3,0.92)';
          ctx.strokeText(label, sx, sy + r + 6);
          ctx.fillStyle = focusIds.has(n.id) || n.id === this.activeId ? '#fff0f2' : 'rgba(255,214,220,0.8)';
          ctx.fillText(label, sx, sy + r + 6);
        }
      }
      ctx.globalAlpha = 1;
    }

    _roundRect(x, y, w, h, r) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    exportPNG() {
      try {
        const tmp = document.createElement('canvas');
        tmp.width = this.canvas.width;
        tmp.height = this.canvas.height;
        const tctx = tmp.getContext('2d');
        tctx.fillStyle = '#070304';
        tctx.fillRect(0, 0, tmp.width, tmp.height);
        tctx.drawImage(this.canvas, 0, 0);
        tmp.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'leakedwiki-graph.png';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 3000);
        }, 'image/png');
      } catch (e) { console.error(e); }
    }
  }

  A.GraphView = GraphView;
})();
