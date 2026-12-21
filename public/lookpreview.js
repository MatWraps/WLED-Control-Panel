// Preview a theme look before sending it: draws an approximation of the WLED effect for each controller into the
// live-preview frames, so My house (Layout) and the strips in the preview bar show it on your own lights. Nothing is
// sent to the controllers until you press "Send to lights". Effects are approximations of WLED's, close enough to
// judge colors, movement, speed and direction. Puck/bulb controllers get the look's puck version, like the real thing.
(() => {
  const SPACED = new Set(['puck', 'bullet', 'bulb', 'square']);
  const isSpaced = d => Object.values(d?.ledStyle || {}).some(s => SPACED.has(s));
  const fract = x => x - Math.floor(x);
  const hash = (a, b = 0) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const add = (a, b) => [Math.min(255, a[0] + b[0]), Math.min(255, a[1] + b[1]), Math.min(255, a[2] + b[2])];
  const BLACK = [0, 0, 0], WHITE = [255, 255, 255];
  const lit = c => c && c[0] + c[1] + c[2] > 0;
  const hsv = h => { const f = n => { const k = (n + h * 6) % 6; return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };
  const smooth = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i, s) * (1 - u) + hash(i + 1, s) * u; };

  // WLED's built-in color palettes, as used with the segment's 3 colors (FX_fcn.cpp loadPalette).
  function palette(name, col) {
    const [p, s, t] = col;
    const n = String(name || '').replace(/^\*\s*/, '').toLowerCase();
    if (n === 'color 1') return () => p;
    if (n === 'colors 1&2') return x => (fract(x) < 0.5 ? p : s);
    if (n === 'default' || n === 'rainbow') return x => hsv(fract(x));
    const e = lit(t) ? [p, p, p, p, p, s, s, s, s, s, t, t, t, t, t, p] : [p, p, p, p, p, p, p, p, s, s, s, s, s, s, s, s];
    return x => e[Math.floor(fract(x) * 16)];
  }

  // One frame of one effect on n LEDs. t in seconds. Returns an array of [r,g,b].
  function effect(seg, n, t) {
    const fx = [].concat(seg.fxName || 'Solid')[0];
    const col = (seg.col || [WHITE, BLACK, BLACK]).map(c => c || BLACK);
    const P = palette(seg.palName, col);
    const sx = seg.sx ?? 128, ix = seg.ix ?? 128;
    const v = 0.15 + sx / 110; // speed factor
    const out = new Array(n);
    const each = f => { for (let i = 0; i < n; i++) out[i] = f(i, i / Math.max(1, n)); return out; };
    const name = fx.toLowerCase();
    const bg = col[1];

    if (name === 'solid') return each(() => col[0]);
    if (/^(fairytwinkle|fairy|twinkleup|twinklefox|twinklecat|twinkle|colortwinkles)$/.test(name)) {
      const dense = 0.25 + ix / 340, dimBg = /twinklefox|twinklecat/.test(name) ? scale(bg, 1 / 16) : bg;
      return each(i => {
        if (hash(i, 9) > dense) return dimBg;
        const b = Math.pow(Math.max(0, Math.sin(t * v * (0.6 + hash(i, 2)) * 1.6 + hash(i, 3) * 6.28)), 2.2);
        return mix(dimBg, P(hash(i, 4)), b);
      });
    }
    if (/multi comet|meteor/.test(name)) {
      const many = name === 'multi comet' ? Math.max(2, Math.round(n / 25)) : 1;
      const tail = name === 'multi comet' ? 3 + (255 - ix) / 18 : 2 + ix / 12;
      const base = name === 'multi comet' ? bg : BLACK;
      return each(i => {
        let c = base;
        for (let m = 0; m < many; m++) {
          const head = fract(t * v * 0.18 * (1 + hash(m, 5) * 0.6) + hash(m, 6)) * (n + tail);
          const d = head - i;
          if (d >= 0 && d < tail) c = add(c, scale(P(m / many), Math.pow(1 - d / tail, 1.6)));
        }
        return c;
      });
    }
    if (name === 'tetrix') {
      const w = 1 + Math.round(ix / 32) + 3, period = 30 / v, ph = fract(t / period);
      const filled = Math.floor(ph * n * 1.05), fall = (t * v * 9) % w;
      return each(i => {
        const fromTop = n - 1 - i;
        if (i < filled) return P(Math.floor(i / w) * 0.37);
        if (fromTop < fall + w && fromTop >= fall && i >= filled) return P(Math.floor(filled / w) * 0.37);
        return bg;
      });
    }
    if (name === 'railway') { const k = 0.5 + 0.5 * Math.sin(t * v * 2.2); return each(i => (i % 2 ? mix(col[0], col[1], k) : mix(col[1], col[0], k))); }
    if (/sinelon|scanner/.test(name)) {
      const pos = (0.5 + 0.5 * Math.sin(t * v * 1.2)) * (n - 1), trail = 2 + ix / 12;
      return each(i => { const d = Math.abs(i - pos); return d < 0.7 ? P(0) : d < trail ? mix(bg, P(0), Math.pow(1 - d / trail, 2) * 0.7) : bg; });
    }
    if (/ripple|spots/.test(name)) {
      const spots = /spots/.test(name), count = spots ? Math.max(2, Math.round(n / (6 + (255 - ix) / 12))) : 1 + Math.round(ix / 60);
      return each(i => {
        let c = bg;
        for (let r = 0; r < count; r++) {
          const life = 2.5 / v, age = fract((t + hash(r, 7) * life) / life), center = spots ? (r + 0.5) * n / count : hash(r, Math.floor((t + hash(r, 7) * life) / life)) * n;
          const radius = spots ? (1 - Math.abs(age * 2 - 1)) * n / count * 0.45 : age * n * 0.25;
          const d = Math.abs(i - center), k = spots ? Math.max(0, 1 - d / Math.max(0.6, radius)) : Math.max(0, 1 - Math.abs(d - radius) / 1.6) * (1 - age);
          if (k > 0) c = add(c, scale(P(r / count), k));
        }
        return c;
      });
    }
    if (/bouncing balls|popcorn/.test(name)) {
      const balls = 1 + Math.round(ix / 50);
      return each(i => { let c = bg; for (let b = 0; b < balls; b++) { const h = Math.abs(Math.sin(t * v * (0.8 + hash(b, 1)) + b)) * (n - 1); if (Math.abs(i - h) < 0.8) c = P(b / balls); } return c; });
    }
    if (name === 'chase') {
      const a = Math.floor(fract(t * ((sx >> 2) + 1) / 65.536) * n), size = 1 + Math.floor((ix * n) / 1024);
      const c2 = lit(col[2]) ? col[2] : col[0];
      return each((i, x) => { const d = ((i - a) % n + n) % n; return d < size ? c2 : d < size * 2 ? col[0] : P(x); });
    }
    if (name === 'chase 2' || name === 'running') {
      const w = 1 + Math.round(ix / 16); const off = t * v * 6;
      return each(i => (Math.floor((i + off) / w) % 2 ? col[1] : col[0]));
    }
    if (name === 'chase 3') { // WLED tricolor_chase, step for step
      const cycle = (50 + (255 - sx) * 2) / 1000, w = 1 + (ix >> 4), it = Math.floor(t / cycle);
      return each((i, x) => { const idx = (it + (n - 1 - i)) % (w * 3); return idx > w * 2 - 1 ? P(x) : idx > w - 1 ? col[0] : col[2]; });
    }
    if (name === 'loading' || name === 'percent') { const f = fract(t * v * 0.12) * n; return each(i => (i < f ? scale(P(i / n), Math.max(0.25, 1 - (f - i) / (n * 0.6))) : bg)); }
    if (name === 'sparkle dark' || name === 'sparkle+') { const fr = Math.floor(t * v * 12); return each((i, x) => (hash(i, fr) > 0.985 - ix / 4000 ? col[1] : P(x))); }
    if (name === 'chase flash') { const fr = Math.floor(t * 14), pos = Math.floor(t * v * 6) % Math.max(1, n); return each(i => (((i - pos + n) % n) < 2 && fr % 2 ? col[1] : col[0])); }
    if (/fireworks 1d|fireworks starburst|fireworks/.test(name)) {
      const cyc = 2.4 / v, k = fract(t / cyc), id = Math.floor(t / cyc), apex = (0.45 + hash(id, 3) * 0.45) * n;
      return each(i => {
        if (k < 0.35) { const p = (k / 0.35) * apex; return Math.abs(i - p) < 1 ? WHITE : bg; }
        const age = (k - 0.35) / 0.65, d = Math.abs(i - apex), spread = age * n * 0.18;
        return d < spread ? scale(P(hash(i, id)), (1 - age) * (hash(i, id + 1) > 0.4 ? 1 : 0.3)) : bg;
      });
    }
    if (name === 'chunchun') {
      const birds = Math.max(3, Math.round(n / 12));
      return each(i => { for (let b = 0; b < birds; b++) { const p = fract(t * v * 0.12 + b / birds + 0.06 * Math.sin(t * 3 + b)) * n; if (Math.abs(i - p) < 0.7) return P(b / birds); } return bg; });
    }
    if (name === 'dancing shadows') {
      return each(i => { let c = BLACK; for (let s = 0; s < 4; s++) { const p = (0.5 + 0.5 * Math.sin(t * v * 0.35 * (1 + s * 0.4) + s * 2)) * n, w = n * 0.12; c = add(c, scale(P(s / 4), Math.max(0, 1 - Math.abs(i - p) / w))); } return c; });
    }
    if (/noise|colorwaves|phased|aurora|pacifica|lake|plasma|flow/.test(name)) {
      return each((i, x) => { const k = smooth(x * 6 + t * v * 0.4, 1); const b = name === 'phased' ? 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(x * 10 - t * v * 1.5)) : 0.55 + 0.45 * smooth(x * 9 - t * v * 0.3, 2); return scale(P(k), b); });
    }
    if (/candle|fire/.test(name)) return each((i, x) => scale(name === 'candle multi' ? P(x) : col[0], 0.45 + 0.55 * smooth(t * v * 6 + i * 13.1, i)));
    if (/glitter/.test(name)) { const fr = Math.floor(t * v * 10); return each((i, x) => (hash(i, fr) > 0.97 - ix / 2500 ? WHITE : name === 'solid glitter' ? col[0] : P(x))); }
    if (/breathe|heartbeat/.test(name)) { const k = name === 'heartbeat' ? Math.pow(Math.max(0, Math.sin(t * v * 4)), 6) : 0.5 + 0.5 * Math.sin(t * v * 1.2); return each(() => mix(bg, col[0], 0.1 + 0.9 * k)); }
    if (/fade/.test(name)) { const k = fract(t * v * 0.1) * 3, a = Math.floor(k); return each(() => mix(col[a % 3] || col[0], col[(a + 1) % 3] || col[0], k - a)); }
    if (/wipe/.test(name)) { const k = fract(t * v * 0.15) * 2, a = Math.floor(k), f = (k - a) * n; return each(i => (i < f ? col[(a + 1) % 2] : col[a % 2])); }
    if (/theater/.test(name)) { const off = Math.floor(t * v * 6); return each(i => ((i + off) % 3 === 0 ? col[0] : bg)); }
    if (/solid pattern/.test(name)) { const w = 1 + Math.round(ix / 20); return each(i => col[Math.floor(i / w) % 3] || col[0]); }
    if (/lightning|strobe/.test(name)) { const fr = Math.floor(t * 12); const on = hash(fr, 1) > 0.86; return each(() => (on ? WHITE : bg)); }
    if (/halloween eyes/.test(name)) { const fr = Math.floor(t * v); return each(i => { const e = Math.floor(i / 6); return hash(e, fr) > 0.8 && i % 6 < 2 ? col[0] : BLACK; }); }
    if (/drip|rain/.test(name)) { return each(i => { const p = fract(t * v * 0.3 + hash(Math.floor(i / 8), 3)) * 8; return Math.abs((i % 8) - p) < 0.8 ? P(hash(i, 1)) : bg; }); }
    if (/rainbow|colorloop/.test(name)) return each((i, x) => hsv(fract(x + t * v * 0.1)));
    if (/dissolve/.test(name)) { const fr = Math.floor(t * v * 2); return each(i => (hash(i, fr) > 0.5 ? col[0] : bg)); }
    if (/juggle|bpm/.test(name)) return each((i, x) => { let c = BLACK; for (let d = 0; d < 4; d++) { const p = (0.5 + 0.5 * Math.sin(t * v * (0.6 + d * 0.3))) * n; if (Math.abs(i - p) < 1.5) c = add(c, P(d / 4)); } return c; });
    // Anything else: moving blocks of the colors.
    const off = t * v * 4;
    return each(i => col[Math.floor((i + off) / 4) % 3] || col[0]);
  }

  // Reverse / mirror the way WLED would, relative to how the segment is set up (we assume "as wired").
  function frame(seg, n, t) {
    const dir = seg.dir || 'ltr', mirror = dir === 'out', rev = dir !== 'ltr';
    const m = mirror ? Math.ceil(n / 2) : n;
    const raw = effect(seg, m, t);
    const out = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      let k = mirror ? (i < m ? i : n - 1 - i) : i;
      if (rev) k = m - 1 - k;
      const c = raw[Math.max(0, Math.min(m - 1, k))] || BLACK;
      out[i * 3] = c[0]; out[i * 3 + 1] = c[1]; out[i * 3 + 2] = c[2];
    }
    return out;
  }

  /** The segment a controller would really get: the puck version on spaced lights. */
  function segForDevice(seg, dev) {
    const { puck, ...rest } = seg;
    return puck && isSpaced(dev) ? { ...rest, ...puck } : rest;
  }

  // ---------- running a preview ----------
  const PV = { timer: null, ids: [], bar: null, segOf: null, t0: 0 };
  function stop() {
    clearInterval(PV.timer); PV.timer = null;
    const Live = window.PanelApp?.Live;
    if (Live) { Live.preview = false; for (const id of PV.ids) Live.frames.delete(id); }
    PV.bar?.remove(); PV.bar = null; PV.ids = [];
  }
  // segOf(t): the segment to show at time t (a holiday night changes look as it goes). title(t): what is showing.
  function start({ devices, segOf, title, onSend, onBack, sendLabel }) {
    stop();
    const A = window.PanelApp, Live = A.Live;
    Live.preview = true;
    PV.ids = devices.map(d => d.id);
    PV.t0 = performance.now();
    const el = A.el;
    const label = el('b', {}, '');
    const strips = devices.map(d => {
      const c = el('canvas', { class: 'pv-strip' + (isSpaced(d) ? ' spaced' : ''), title: d.name });
      return { d, c };
    });
    const done = fn => () => { stop(); fn?.(); };
    PV.bar = el('div', { class: 'pv-bar' },
      el('div', { class: 'pv-head' }, el('span', {}, '👁 '), label, el('span', { class: 'grow' }),
        el('button', { class: 'btn ghost xs', onclick: done(onBack) }, '← Back'),
        el('button', { class: 'btn xs', onclick: done(onSend) }, sendLabel || 'Send to lights')),
      el('p', { class: 'hint' }, 'Preview only: nothing has been sent to your lights yet. It is a close copy of the WLED effect, drawn on your own controllers (puck and bulb lights get their puck version).'),
      el('div', { class: 'pv-strips' }, strips.map(s => el('div', { class: 'pv-row' }, el('span', {}, s.d.name), s.c))));
    document.body.append(PV.bar);
    const tick = () => {
      const t = (performance.now() - PV.t0) / 1000;
      const seg = segOf(t);
      label.textContent = title(t);
      for (const s of strips) {
        const n = Math.max(1, Math.min(2000, s.d.ledCount || 50));
        const rgb = frame(segForDevice(seg, s.d), n, t);
        Live.frames.set(s.d.id, { rgb, at: Date.now() });
        drawStrip(s.c, rgb, n, isSpaced(s.d));
      }
    };
    tick();
    PV.timer = setInterval(tick, 50);
  }
  function drawStrip(c, rgb, n, spaced) {
    const show = Math.min(n, spaced ? 60 : 150);
    const W = c.clientWidth || 300, H = c.clientHeight || 14;
    if (c.width !== W) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, W, H);
    const step = W / show;
    for (let k = 0; k < show; k++) {
      const i = Math.floor((k * n) / show) * 3;
      ctx.fillStyle = `rgb(${rgb[i]},${rgb[i + 1]},${rgb[i + 2]})`;
      if (spaced) { ctx.beginPath(); ctx.arc(step * (k + 0.5), H / 2, Math.min(step * 0.32, H * 0.42), 0, 7); ctx.fill(); }
      else ctx.fillRect(step * k, 2, Math.ceil(step), H - 4);
    }
  }

  window.LookPreview = { start, stop, frame, effect, segForDevice, isSpaced, palette, running: () => !!PV.timer };
})();
