/* LeakedWiki.site — offline canvas world map (Web Mercator) with geo-pinned notes */
(function () {
  'use strict';
  const A = window.Atlas;
  const WORLD_W = 4000;
  const WORLD_H = 2000;
  const DEG = Math.PI / 180;

  function clampLat(lat) { return Math.max(-85.05, Math.min(85.05, lat)); }
  function lngToX(lng) { return ((lng + 180) / 360) * WORLD_W; }
  function latToY(lat) {
    const phi = clampLat(lat) * DEG;
    const y = (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
    return y * WORLD_H;
  }
  function xToLng(x) { return (x / WORLD_W) * 360 - 180; }
  function yToLat(y) {
    const n = Math.PI * (1 - (2 * y) / WORLD_H);
    return Math.atan(Math.sinh(n)) / DEG;
  }

  let worldCache = null;
  function buildWorld() {
    if (worldCache) return worldCache;
    const features = [];
    const raw = window.ATLAS_WORLD || [];
    for (const f of raw) {
      const path = new Path2D();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const worldPolys = [];
      for (const poly of f.polys) {
        const wPoly = [];
        for (const ring of poly) {
          const wRing = [];
          for (let i = 0; i < ring.length; i++) {
            const x = lngToX(ring[i][0]);
            const y = latToY(ring[i][1]);
            wRing.push([x, y]);
            if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
          path.closePath();
          wPoly.push(wRing);
        }
        worldPolys.push(wPoly);
      }
      const label = f.label ? { x: lngToX(f.label[0]), y: latToY(f.label[1]) } : null;
      features.push({ name: f.name, path, label, worldPolys, bbox: [minX, minY, maxX, maxY] });
    }
    worldCache = features;
    return features;
  }

  function pointInFeature(f, wx, wy) {
    let inside = false;
    for (const poly of f.worldPolys) {
      for (const ring of poly) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
          if ((yi > wy) !== (yj > wy) && wx < ((xj - xi) * (wy - yi)) / (yj - yi) + xi) inside = !inside;
        }
      }
    }
    return inside;
  }

  function hexToRgba(hex, alpha) {
    const h = String(hex || '#ff5c6c').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
    return 'rgba(' + parseInt(full.slice(0, 2), 16) + ',' + parseInt(full.slice(2, 4), 16) + ',' + parseInt(full.slice(4, 6), 16) + ',' + alpha + ')';
  }

  class MapView {
    constructor(root, opts) {
      this.root = root;
      this.opts = opts || {};
      this.canvas = root.querySelector('canvas');
      this.ctx = this.canvas.getContext('2d');
      this.popupEl = root.querySelector('.map-popup');
      this.listEl = root.querySelector('.map-list');
      this.filterEl = root.querySelector('.map-filter');
      this.countEl = root.querySelector('.map-count');
      this.countryEl = root.querySelector('.map-country');
      this.emptyEl = root.querySelector('.map-empty');

      this.world = buildWorld();
      this.markers = [];
      this.markerById = new Map();
      this.selectedId = null;
      this.hoverId = null;
      this.hoverCountry = -1;
      this.state = { cx: WORLD_W / 2, cy: WORLD_H / 2, k: 0 };
      this.kFit = 0;
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.userMoved = false;
      this.drag = null;
      this.suppressClick = false;
      this._anim = null;

      this._bind();
      this._resize();
    }

    _bind() {
      const c = this.canvas;
      c.addEventListener('pointerdown', (e) => this._onDown(e));
      c.addEventListener('pointermove', (e) => this._onMove(e));
      c.addEventListener('pointerup', (e) => this._onUp(e));
      c.addEventListener('pointercancel', (e) => this._onUp(e));
      c.addEventListener('pointerleave', () => {
        if (!this.drag) {
          this._setHover(null);
          this._setCountry(-1);
        }
      });
      c.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
      c.addEventListener('click', (e) => this._onClick(e));
      c.addEventListener('dblclick', (e) => this._onDblClick(e));
      c.addEventListener('contextmenu', (e) => e.preventDefault());

      this.root.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-map-action]');
        if (actionBtn) {
          const action = actionBtn.getAttribute('data-map-action');
          if (action === 'fit') this.fit();
          else if (action === 'in') this.zoomBy(1.45);
          else if (action === 'out') this.zoomBy(1 / 1.45);
          else if (action === 'new') {
            const lat = yToLat(this.state.cy), lng = xToLng(this.state.cx);
            if (typeof this.opts.onCreateLocation === 'function') this.opts.onCreateLocation(lat, lng);
          } else if (action === 'osm') {
            const q = (this.filterEl && this.filterEl.value || '').trim();
            if (q) window.open('https://www.openstreetmap.org/search?query=' + encodeURIComponent(q), '_blank', 'noopener');
          }
          return;
        }
        const item = e.target.closest('.map-item[data-id]');
        if (item) {
          this.select(item.getAttribute('data-id'), { fly: true });
          return;
        }
        if (e.target.closest('.mp-close')) { this.select(null); return; }
        if (e.target.closest('[data-map-open]')) {
          const id = this.selectedId;
          if (id && typeof this.opts.onOpen === 'function') this.opts.onOpen(id);
        }
      });

      if (this.filterEl) {
        this.filterEl.addEventListener('input', () => this._renderList());
        this.filterEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            const q = this.filterEl.value.trim();
            if (q) window.open('https://www.openstreetmap.org/search?query=' + encodeURIComponent(q), '_blank', 'noopener');
          }
        });
      }

      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(() => this._resize());
        this._ro.observe(this.root);
      } else {
        window.addEventListener('resize', () => this._resize());
      }
    }

    _resize() {
      const w = this.root.clientWidth, h = this.root.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (w === this.width && h === this.height && dpr === this.dpr) return;
      this.width = w; this.height = h; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.kFit = Math.min(w / WORLD_W, h / WORLD_H) * 0.94;
      if (!this.state.k || !this.userMoved) this._fitRaw();
      else { this._clampView(); this.draw(); }
    }

    _fitRaw() {
      this.state.k = this.kFit;
      this.state.cx = WORLD_W / 2;
      this.state.cy = WORLD_H / 2;
      this.userMoved = false;
      this.draw();
    }

    fit() { this._fitRaw(); }

    _clampView() {
      const minK = this.kFit * 0.82, maxK = this.kFit * 110;
      this.state.k = A.util.clamp(this.state.k, minK, maxK);
      const marginX = WORLD_W * 0.3, marginY = WORLD_H * 0.3;
      this.state.cx = A.util.clamp(this.state.cx, -marginX, WORLD_W + marginX);
      this.state.cy = A.util.clamp(this.state.cy, -marginY, WORLD_H + marginY);
    }

    zoomBy(factor) {
      const wx = this.state.cx, wy = this.state.cy;
      this.state.k = A.util.clamp(this.state.k * factor, this.kFit * 0.82, this.kFit * 110);
      this.state.cx = wx; this.state.cy = wy;
      this.userMoved = true;
      this._clampView();
      this.draw();
    }

    worldToScreen(x, y) {
      return [(x - this.state.cx) * this.state.k + this.width / 2, (y - this.state.cy) * this.state.k + this.height / 2];
    }
    screenToWorld(sx, sy) {
      return [(sx - this.width / 2) / this.state.k + this.state.cx, (sy - this.height / 2) / this.state.k + this.state.cy];
    }

    setData(notes) {
      const markers = [];
      for (const note of notes || []) {
        if (note.lat == null || note.lng == null) continue;
        const lat = Number(note.lat), lng = Number(note.lng);
        if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
        const meta = A.osint.typeMeta(note.type);
        const m = {
          id: note.id, title: note.title, type: note.type, icon: meta.icon, color: meta.color,
          label: meta.label, lat, lng, wx: lngToX(lng), wy: latToY(lat), note
        };
        markers.push(m);
      }
      markers.sort((a, b) => a.title.localeCompare(b.title));
      this.markers = markers;
      this.markerById = new Map(markers.map((m) => [m.id, m]));
      if (this.selectedId && !this.markerById.has(this.selectedId)) this.selectedId = null;
      this._renderList();
      if (this.selectedId) this._renderPopup();
      if (this.emptyEl) this.emptyEl.classList.toggle('hidden', markers.length > 0);
      this.draw();
    }

    _renderList() {
      if (!this.listEl) return;
      const q = (this.filterEl && this.filterEl.value || '').trim().toLowerCase();
      const items = this.markers.filter((m) => !q || m.title.toLowerCase().includes(q) || m.label.toLowerCase().includes(q));
      if (this.countEl) this.countEl.textContent = this.markers.length + ' pinned';
      if (!items.length) {
        this.listEl.innerHTML = '<div class="map-list-empty">' + (this.markers.length ? 'No pinned notes match this filter.' : 'No geo-located notes yet.') + '</div>';
        return;
      }
      this.listEl.innerHTML = items.map((m) => {
        const sel = m.id === this.selectedId ? ' selected' : '';
        return '<button class="map-item' + sel + '" data-id="' + A.util.esc(m.id) + '">' +
          '<span class="mi-icon" style="border-color:' + m.color + '">' + m.icon + '</span>' +
          '<span class="mi-body"><span class="mi-title">' + A.util.esc(m.title) + '</span>' +
          '<span class="mi-sub">' + A.util.esc(m.label) + ' · ' + m.lat.toFixed(3) + ', ' + m.lng.toFixed(3) + '</span></span></button>';
      }).join('');
    }

    select(id, opts) {
      opts = opts || {};
      if (!id) {
        this.selectedId = null;
        if (this.popupEl) this.popupEl.classList.add('hidden');
        this._renderList();
        this.draw();
        return;
      }
      const m = this.markerById.get(id);
      if (!m) return;
      this.selectedId = id;
      if (opts.fly) this._animateTo(m.wx, m.wy, Math.max(this.state.k, this.kFit * 10));
      else this.draw();
      this._renderPopup();
      this._renderList();
      this._positionPopup();
    }

    focusNote(id) {
      const m = this.markerById.get(id);
      if (!m) { this.select(null); return false; }
      this.selectedId = id;
      this._renderPopup();
      this._renderList();
      this._animateTo(m.wx, m.wy, Math.max(this.state.k, this.kFit * 14));
      return true;
    }

    _animateTo(cx, cy, k) {
      if (this._anim) cancelAnimationFrame(this._anim);
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) {
        this.state.cx = cx; this.state.cy = cy; this.state.k = k;
        this.userMoved = true; this._clampView(); this.draw(); this._positionPopup();
        return;
      }
      const start = { cx: this.state.cx, cy: this.state.cy, k: this.state.k };
      const t0 = performance.now();
      const dur = 420;
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur);
        const e = ease(t);
        this.state.cx = start.cx + (cx - start.cx) * e;
        this.state.cy = start.cy + (cy - start.cy) * e;
        this.state.k = start.k + (k - start.k) * e;
        this.userMoved = true;
        this._clampView();
        this.draw();
        this._positionPopup();
        if (t < 1) this._anim = requestAnimationFrame(step);
        else this._anim = null;
      };
      this._anim = requestAnimationFrame(step);
    }

    _renderPopup() {
      if (!this.popupEl) return;
      const m = this.selectedId ? this.markerById.get(this.selectedId) : null;
      if (!m) { this.popupEl.classList.add('hidden'); return; }
      const lat = m.lat.toFixed(5), lng = m.lng.toFixed(5);
      this.popupEl.innerHTML =
        '<div class="map-popup-head"><span class="mp-icon" style="border-color:' + m.color + '">' + m.icon + '</span>' +
        '<div class="mp-titles"><div class="mp-title">' + A.util.esc(m.title) + '</div><div class="mp-sub">' + A.util.esc(m.label) + ' · ' + lat + ', ' + lng + '</div></div>' +
        '<button class="mp-close" title="Close">×</button></div>' +
        '<div class="mp-actions">' +
        '<button class="btn small primary" data-map-open>Open note</button>' +
        '<a class="btn small" href="https://www.openstreetmap.org/?mlat=' + m.lat + '&mlon=' + m.lng + '#map=16/' + m.lat + '/' + m.lng + '" target="_blank" rel="noopener noreferrer">OSM ↗</a>' +
        '<a class="btn small" href="https://www.google.com/maps?q=' + m.lat + ',' + m.lng + '" target="_blank" rel="noopener noreferrer">Google ↗</a>' +
        '</div>';
      this.popupEl.classList.remove('hidden');
      this._positionPopup();
    }

    _positionPopup() {
      if (!this.popupEl || this.popupEl.classList.contains('hidden') || !this.selectedId) return;
      const m = this.markerById.get(this.selectedId);
      if (!m) return;
      const [sx, sy] = this.worldToScreen(m.wx, m.wy);
      const pw = this.popupEl.offsetWidth || 260;
      const ph = this.popupEl.offsetHeight || 110;
      let left = sx + 18;
      if (left + pw > this.width - 12) left = sx - pw - 18;
      left = A.util.clamp(left, 12, Math.max(12, this.width - pw - 12));
      let top = sy - ph / 2;
      top = A.util.clamp(top, 12, Math.max(12, this.height - ph - 12));
      this.popupEl.style.left = Math.round(left) + 'px';
      this.popupEl.style.top = Math.round(top) + 'px';
    }

    _hitMarker(sx, sy) {
      for (let i = this.markers.length - 1; i >= 0; i--) {
        const m = this.markers[i];
        const [mx, my] = this.worldToScreen(m.wx, m.wy);
        const dx = sx - mx, dy = sy - my;
        if (dx * dx + dy * dy <= 16 * 16) return m;
      }
      return null;
    }

    _countryAt(sx, sy) {
      const [wx, wy] = this.screenToWorld(sx, sy);
      if (wx < 0 || wx > WORLD_W || wy < 0 || wy > WORLD_H) return -1;
      for (let i = 0; i < this.world.length; i++) {
        const f = this.world[i];
        const b = f.bbox;
        if (wx < b[0] || wx > b[2] || wy < b[1] || wy > b[3]) continue;
        if (pointInFeature(f, wx, wy)) return i;
      }
      return -1;
    }

    _setHover(id) {
      if (this.hoverId === id) return;
      this.hoverId = id;
      this.canvas.style.cursor = id ? 'pointer' : (this.drag ? 'grabbing' : 'grab');
      this.draw();
    }

    _setCountry(idx) {
      if (this.hoverCountry === idx) return;
      this.hoverCountry = idx;
      if (this.countryEl) this.countryEl.textContent = idx >= 0 ? this.world[idx].name : '';
      this.draw();
    }

    _local(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    _onDown(e) {
      if (e.button !== 0) return;
      const p = this._local(e);
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      this.drag = { x: p.x, y: p.y, cx: this.state.cx, cy: this.state.cy, moved: false, pointerId: e.pointerId };
      this.suppressClick = false;
    }

    _onMove(e) {
      const p = this._local(e);
      if (this.drag) {
        const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
        if (!this.drag.moved && Math.hypot(dx, dy) > 3) {
          this.drag.moved = true;
          this.canvas.style.cursor = 'grabbing';
          if (this._anim) { cancelAnimationFrame(this._anim); this._anim = null; }
        }
        if (this.drag.moved) {
          this.state.cx = this.drag.cx - dx / this.state.k;
          this.state.cy = this.drag.cy - dy / this.state.k;
          this.userMoved = true;
          this._clampView();
          this.draw();
          this._positionPopup();
          return;
        }
      }
      const m = this._hitMarker(p.x, p.y);
      if (m) {
        this._setHover(m.id);
        this._setCountry(-1);
        if (this.countryEl) this.countryEl.textContent = '';
      } else {
        this._setHover(null);
        if (this.countryEl) this.countryEl.textContent = '';
        this._setCountry(this._countryAt(p.x, p.y));
      }
    }

    _onUp(e) {
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (this.drag && this.drag.moved) this.suppressClick = true;
      this.drag = null;
      this.canvas.style.cursor = this.hoverId ? 'pointer' : 'grab';
    }

    _onClick(e) {
      if (this.suppressClick) { this.suppressClick = false; return; }
      const p = this._local(e);
      const m = this._hitMarker(p.x, p.y);
      if (m) this.select(m.id);
      else if (this.selectedId) this.select(null);
    }

    _onDblClick(e) {
      const p = this._local(e);
      if (this._hitMarker(p.x, p.y)) return;
      const [wx, wy] = this.screenToWorld(p.x, p.y);
      const lng = xToLng(wx), lat = yToLat(wy);
      if (lat < -85 || lat > 85 || lng < -180 || lng > 180) return;
      if (typeof this.opts.onCreateLocation === 'function') this.opts.onCreateLocation(lat, lng);
    }

    _onWheel(e) {
      e.preventDefault();
      const p = this._local(e);
      const [wx, wy] = this.screenToWorld(p.x, p.y);
      const factor = Math.exp(-e.deltaY * 0.0014);
      const k2 = A.util.clamp(this.state.k * factor, this.kFit * 0.82, this.kFit * 110);
      this.state.k = k2;
      this.state.cx = wx - (p.x - this.width / 2) / k2;
      this.state.cy = wy - (p.y - this.height / 2) / k2;
      this.userMoved = true;
      this._clampView();
      this.draw();
      this._positionPopup();
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx || !this.width || !this.height || !this.state.k) return;
      const w = this.width, h = this.height, dpr = this.dpr;
      const { cx, cy, k } = this.state;
      const ox = w / 2 - cx * k, oy = h / 2 - cy * k;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Map-space transform
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);

      // Graticule
      ctx.lineWidth = 1 / k;
      ctx.strokeStyle = 'rgba(255,120,140,0.075)';
      ctx.beginPath();
      for (let lng = -150; lng <= 150; lng += 30) {
        const x = lngToX(lng);
        ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H);
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        const y = latToY(lat);
        ctx.moveTo(0, y); ctx.lineTo(WORLD_W, y);
      }
      ctx.stroke();

      // Countries
      ctx.lineJoin = 'round';
      for (let i = 0; i < this.world.length; i++) {
        const f = this.world[i];
        ctx.fillStyle = i === this.hoverCountry ? '#34111b' : '#1a0a0f';
        ctx.fill(f.path, 'evenodd');
      }
      ctx.lineWidth = 0.75 / k;
      ctx.strokeStyle = 'rgba(190,86,105,0.46)';
      for (let i = 0; i < this.world.length; i++) ctx.stroke(this.world[i].path);

      // Back to screen space (labels and markers use screen coordinates)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Country labels
      if (k > this.kFit * 2.3) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        const fontSize = A.util.clamp(9 + (k / this.kFit) * 0.8, 10, 12.5);
        ctx.font = '600 ' + fontSize + 'px "Segoe UI", system-ui, sans-serif';
        for (const f of this.world) {
          if (!f.label) continue;
          const [sx, sy] = this.worldToScreen(f.label.x, f.label.y);
          if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;
          const bw = (f.bbox[2] - f.bbox[0]) * k;
          if (bw < 44) continue;
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(8,3,5,0.8)';
          ctx.strokeText(f.name, sx, sy);
          ctx.fillStyle = 'rgba(236,203,209,0.66)';
          ctx.fillText(f.name, sx, sy);
        }
      }

      // Markers
      const showLabels = this.markers.length <= 5 || k >= this.kFit * 2.6;
      for (const m of this.markers) {
        const [sx, sy] = this.worldToScreen(m.wx, m.wy);
        if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) continue;
        const active = m.id === this.selectedId || m.id === this.hoverId;
        const r = active ? 12.5 : 11;
        if (active) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 7, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(m.color, 0.2);
          ctx.fill();
        }
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#0d0709';
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.strokeStyle = m.color;
        ctx.lineWidth = active ? 2.6 : 2;
        ctx.stroke();
        ctx.font = Math.round(r * 1.15) + 'px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f5e6e9';
        ctx.filter = 'grayscale(1) brightness(1.6)';
        ctx.fillText(m.icon, sx, sy + 1);
        ctx.filter = 'none';

        if (showLabels || active) {
          const label = A.util.clip(m.title, 32);
          ctx.font = (active ? '600 ' : '') + '12px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = 'rgba(6,2,3,0.92)';
          ctx.strokeText(label, sx + r + 8, sy);
          ctx.fillStyle = active ? '#fff0f2' : 'rgba(250,222,227,0.86)';
          ctx.fillText(label, sx + r + 8, sy);
        }
      }
      this._positionPopup();
    }
  }

  A.MapView = MapView;
  A.mapUtil = { lngToX, latToY, xToLng, yToLat, WORLD_W, WORLD_H };
})();
