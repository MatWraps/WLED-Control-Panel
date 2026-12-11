// Matrix effects drawn by the panel itself (streamed to one matrix over DDP), at the matrix's own resolution.
// These are things WLED's built-in 2D effects can't do: a real clock, a holiday countdown, a picture bouncing around.
// The ones marked `bake` can also be recorded into a GIF, which then plays on the controller by itself (native).
// Each effect: { name, desc, bake, live, init(w, h, P) -> state, draw(st, rgb, t, dt, P) } where rgb is a w*h*3 buffer
// (row-major, top-left first), t = seconds (already scaled by speed), P = { colors: [[r,g,b]...], intensity 0..1, ... }.

// ---------- 3x5 pixel font ----------
const FONT = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  ':': '000010000010000', ' ': '000000000000000', '-': '000000111000000', '!': '010010010000010', '.': '000000000000010',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010', Z: '111001010100111',
};
const textWidth = s => Math.max(0, String(s).length * 4 - 1);
function drawText(rgb, w, h, s, x0, y0, col, scale = 1) {
  let x = x0;
  for (const ch of String(s).toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (g[r * 3 + c] === '1')
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) setPx(rgb, w, h, x + c * scale + sx, y0 + r * scale + sy, col);
    x += 4 * scale;
  }
}
function setPx(rgb, w, h, x, y, c, a = 1) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i = (y * w + x) * 3;
  if (a >= 1) { rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2]; return; }
  rgb[i] += (c[0] - rgb[i]) * a; rgb[i + 1] += (c[1] - rgb[i + 1]) * a; rgb[i + 2] += (c[2] - rgb[i + 2]) * a;
}
function addPx(rgb, w, h, x, y, c, k) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i = (y * w + x) * 3;
  rgb[i] = Math.min(255, rgb[i] + c[0] * k); rgb[i + 1] = Math.min(255, rgb[i + 1] + c[1] * k); rgb[i + 2] = Math.min(255, rgb[i + 2] + c[2] * k);
}
const fade = (rgb, k) => { for (let i = 0; i < rgb.length; i++) rgb[i] *= k; };
const col = (P, i) => P.colors[i % P.colors.length];
function hsv(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [r * 255, g * 255, b * 255];
}
// Pick the biggest font scale that fits.
function fitScale(text, w, h, maxH = h) { let s = 1; while (textWidth(text) * (s + 1) <= w && 5 * (s + 1) <= maxH) s++; return s; }

// ---------- countdown targets ----------
function nextDate(month, day, now) {
  const y = now.getFullYear();
  let d = new Date(y, month - 1, day);
  if (d - now < -86400e3 + 1) d = new Date(y + 1, month - 1, day);
  return d;
}
const COUNTDOWNS = {
  christmas: { label: 'Christmas', at: now => nextDate(12, 25, now), word: 'XMAS' },
  newyear: { label: 'New Year', at: now => nextDate(1, 1, now), word: 'NEW YEAR' },
  halloween: { label: 'Halloween', at: now => nextDate(10, 31, now), word: 'BOO' },
  july4: { label: 'Fourth of July', at: now => nextDate(7, 4, now), word: 'JULY 4' },
  valentines: { label: "Valentine's Day", at: now => nextDate(2, 14, now), word: 'LOVE' },
};

// Local wall clock in the panel's time zone (same as schedules use).
let tzOf = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function setTimeZone(fn) { tzOf = fn; }
function wallClock() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tzOf(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, m: +p.minute, s: +p.second };
}

const EFFECTS = {
  clock: {
    name: 'Clock', desc: 'The time, big and bright. Colon blinks every second.', live: true,
    options: { h24: { label: '24-hour', type: 'bool', def: false } },
    init: () => ({}),
    draw(st, rgb, t, dt, P, w, h) {
      rgb.fill(0);
      const c = wallClock();
      let hh = c.h; if (!P.h24) { hh = hh % 12 || 12; }
      const hs = String(hh).padStart(P.h24 ? 2 : 1, ' '), ms = String(c.m).padStart(2, '0');
      const colon = c.s % 2 === 0 ? ':' : ' ';
      const text = hs.trimStart() + colon + ms;
      const s = fitScale(text, w, h);
      const tw = textWidth(text) * s, x = Math.floor((w - tw) / 2), y = Math.floor((h - 5 * s) / 2);
      drawText(rgb, w, h, text, x, y, col(P, 0), s);
      // Seconds as a thin progress line under the time when there is room.
      if (h >= 5 * s + 3) { const n = Math.round((c.s / 59) * (w - 1)); for (let i = 0; i <= n; i++) setPx(rgb, w, h, i, h - 1, col(P, 1), 0.6); }
    },
  },
  countdown: {
    name: 'Holiday countdown', desc: 'Days to go until Christmas, New Year or another holiday, with a twinkle.', live: true,
    options: { to: { label: 'Count down to', type: 'select', def: 'christmas', choices: Object.fromEntries(Object.entries(COUNTDOWNS).map(([k, v]) => [k, v.label])) } },
    init: () => ({ sparks: [] }),
    draw(st, rgb, t, dt, P, w, h) {
      fade(rgb, 0.8);
      const c = wallClock();
      const today = new Date(c.y, c.mo - 1, c.d);
      const tgt = (COUNTDOWNS[P.to] || COUNTDOWNS.christmas).at(today);
      const days = Math.round((tgt - today) / 86400e3);
      const word = (COUNTDOWNS[P.to] || COUNTDOWNS.christmas).word;
      const big = days === 0 ? word : String(days);
      const small = days === 0 ? '' : days === 1 ? 'DAY' : 'DAYS';
      const room = small && h >= 13 ? h - 7 : h;
      const s = fitScale(big, w, room);
      const tw = textWidth(big) * s, x = Math.floor((w - tw) / 2), y = small && h >= 13 ? Math.max(0, Math.floor((room - 5 * s) / 2)) : Math.floor((h - 5 * s) / 2);
      drawText(rgb, w, h, big, x, y, col(P, 0), s);
      if (small && h >= 13) drawText(rgb, w, h, small, Math.floor((w - textWidth(small)) / 2), h - 6, col(P, 1), 1);
      // twinkles around the text
      if (Math.random() < 0.5 + P.intensity) st.sparks.push({ x: Math.random() * w, y: Math.random() * h, life: 1 });
      st.sparks = st.sparks.filter(p => (p.life -= dt * 1.5) > 0);
      for (const p of st.sparks) addPx(rgb, w, h, p.x, p.y, col(P, 2), p.life * 0.8);
    },
  },
  fireworks: {
    name: 'Fireworks', desc: 'Rockets go up and burst into falling sparks in your colors.', bake: true,
    init: () => ({ parts: [], next: 0 }),
    draw(st, rgb, t, dt, P, w, h) {
      fade(rgb, Math.pow(0.08, dt));
      st.next -= dt;
      if (st.next <= 0) {
        st.parts.push({ x: w * (0.2 + Math.random() * 0.6), y: h, vx: (Math.random() - 0.5) * w * 0.15, vy: -h * (0.9 + Math.random() * 0.5), rocket: true, c: col(P, Math.floor(Math.random() * 9)), life: 1 });
        st.next = 0.4 + Math.random() * (1.6 - P.intensity * 1.2);
      }
      const out = [];
      for (const p of st.parts) {
        p.vy += h * 0.9 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.rocket) {
          addPx(rgb, w, h, p.x, p.y, [255, 220, 160], 1);
          if (p.vy > -h * 0.1) { // burst
            const n = 18 + Math.round(P.intensity * 20);
            for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, sp = (0.3 + Math.random() * 0.4) * Math.min(w, h) * 1.2; out.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, c: p.c, life: 1, decay: 0.6 + Math.random() * 0.5 }); }
            continue;
          }
          out.push(p);
        } else {
          p.vx *= Math.pow(0.4, dt); p.vy *= Math.pow(0.6, dt);
          p.life -= dt * p.decay;
          if (p.life > 0) { addPx(rgb, w, h, p.x, p.y, p.c, p.life); out.push(p); }
        }
      }
      st.parts = out.slice(-400);
    },
  },
  starfield: {
    name: 'Starfield', desc: 'Flying through space: stars stream out from the middle.', bake: true,
    init: (w, h) => ({ stars: Array.from({ length: 60 }, () => ({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: Math.random() })) }),
    draw(st, rgb, t, dt, P, w, h) {
      fade(rgb, Math.pow(0.02, dt));
      const n = 30 + Math.round(P.intensity * 90);
      while (st.stars.length < n) st.stars.push({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: 1 });
      st.stars.length = Math.min(st.stars.length, n);
      for (const s of st.stars) {
        s.z -= dt * 0.5;
        if (s.z <= 0.05) { s.x = (Math.random() - 0.5) * 2; s.y = (Math.random() - 0.5) * 2; s.z = 1; }
        const px = w / 2 + (s.x / s.z) * w * 0.25, py = h / 2 + (s.y / s.z) * h * 0.25;
        addPx(rgb, w, h, px, py, s.z < 0.3 ? [255, 255, 255] : col(P, Math.floor(Math.abs(s.x * 10))), Math.min(1, 1.2 - s.z));
      }
    },
  },
  snow: {
    name: 'Snow pile', desc: 'Snow falls and piles up at the bottom, then melts away and starts again.', bake: true,
    init: (w, h) => ({ flakes: [], pile: new Float32Array(w), melt: 0 }),
    draw(st, rgb, t, dt, P, w, h) {
      const bg = col(P, 1);
      for (let i = 0; i < w * h; i++) { rgb[i * 3] = bg[0] * 0.08; rgb[i * 3 + 1] = bg[1] * 0.08; rgb[i * 3 + 2] = bg[2] * 0.12; }
      if (Math.random() < dt * w * (0.3 + P.intensity)) st.flakes.push({ x: Math.random() * w, y: -1, vy: 3 + Math.random() * 4, ph: Math.random() * 6 });
      const keep = [];
      for (const f of st.flakes) {
        f.y += f.vy * dt; f.x += Math.sin(t * 2 + f.ph) * dt * 2;
        const cx = Math.max(0, Math.min(w - 1, Math.round(f.x)));
        if (f.y >= h - 1 - st.pile[cx]) { st.pile[cx] += 0.5; const l = Math.max(0, cx - 1), r = Math.min(w - 1, cx + 1); if (st.pile[cx] - st.pile[l] > 1.5) { st.pile[cx] -= 0.5; st.pile[l] += 0.5; } else if (st.pile[cx] - st.pile[r] > 1.5) { st.pile[cx] -= 0.5; st.pile[r] += 0.5; } continue; }
        addPx(rgb, w, h, f.x, f.y, [255, 255, 255], 0.9); keep.push(f);
      }
      st.flakes = keep;
      const full = st.pile.reduce((a, b) => a + b, 0) / (w * h * 0.45);
      if (full >= 1) st.melt = 1;
      if (st.melt) { for (let x = 0; x < w; x++) st.pile[x] = Math.max(0, st.pile[x] - dt * h * 0.15); if (st.pile.every(v => v <= 0)) st.melt = 0; }
      for (let x = 0; x < w; x++) for (let k = 0; k < st.pile[x]; k++) setPx(rgb, w, h, x, h - 1 - k, [220, 230, 255], Math.min(1, st.pile[x] - k));
    },
  },
  lava: {
    name: 'Lava lamp', desc: 'Soft blobs that rise, merge and sink, in your colors.', bake: true,
    init: () => ({ blobs: Array.from({ length: 5 }, (_, i) => ({ x: Math.random(), ph: Math.random() * 6, sp: 0.15 + Math.random() * 0.2, r: 0.16 + Math.random() * 0.1, c: i })) }),
    draw(st, rgb, t, dt, P, w, h) {
      const bg = col(P, 2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = x / w, v = y / h;
        let f = 0, best = 0, bi = 0;
        for (const b of st.blobs) {
          const by = 0.5 + 0.45 * Math.sin(t * b.sp + b.ph), bx = b.x + 0.08 * Math.sin(t * 0.3 + b.ph * 2);
          const d2 = ((u - bx) * w / h) ** 2 + (v - by) ** 2;
          const k = (b.r * b.r) / Math.max(1e-4, d2);
          f += k; if (k > best) { best = k; bi = b.c; }
        }
        const i = (y * w + x) * 3;
        const c = f > 1 ? col(P, bi) : bg, a = f > 1 ? Math.min(1, (f - 1) * 3 + 0.6) : 0.06 + f * 0.1;
        rgb[i] = c[0] * a; rgb[i + 1] = c[1] * a; rgb[i + 2] = c[2] * a;
      }
    },
  },
  rainbow: {
    name: 'Rainbow swirl', desc: 'A smooth rainbow that spins around the middle.', bake: true,
    init: () => ({}),
    draw(st, rgb, t, dt, P, w, h) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const a = Math.atan2(y - h / 2 + 0.5, x - w / 2 + 0.5) / (Math.PI * 2), d = Math.hypot(x - w / 2, y - h / 2) / Math.max(w, h);
        const c = hsv(a + d * (0.5 + P.intensity * 2) - t * 0.15, 1, 1), i = (y * w + x) * 3;
        rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
      }
    },
  },
  bounce: {
    name: 'Bouncing picture', desc: 'One of your pictures, small, bouncing around the edges like an old screen saver.', needsMedia: true,
    init: (w, h) => ({ x: 0, y: 0, vx: 1, vy: 1, hue: 0 }),
    draw(st, rgb, t, dt, P, w, h) {
      rgb.fill(0);
      const pic = P.picture; // { w, h, frames: [{ rgb, ms }], total }
      if (!pic) { drawText(rgb, w, h, '?', w / 2 - 1, h / 2 - 2, [255, 255, 255]); return; }
      const sp = Math.max(w, h) * 0.35;
      st.x += st.vx * sp * dt; st.y += st.vy * sp * dt;
      if (st.x < 0) { st.x = 0; st.vx = 1; } if (st.y < 0) { st.y = 0; st.vy = 1; }
      if (st.x > w - pic.w) { st.x = Math.max(0, w - pic.w); st.vx = -1; } if (st.y > h - pic.h) { st.y = Math.max(0, h - pic.h); st.vy = -1; }
      let ms = (t * 1000) % pic.total, f = pic.frames[0];
      for (const fr of pic.frames) { if (ms < fr.ms) { f = fr; break; } ms -= fr.ms; }
      const ox = Math.round(st.x), oy = Math.round(st.y);
      for (let y = 0; y < pic.h; y++) for (let x = 0; x < pic.w; x++) {
        const i = (y * pic.w + x) * 3;
        if (f.rgb[i] + f.rgb[i + 1] + f.rgb[i + 2] > 24) setPx(rgb, w, h, ox + x, oy + y, [f.rgb[i], f.rgb[i + 1], f.rgb[i + 2]]);
      }
    },
  },
};

/** The effects as the UI sees them. */
function list() {
  return Object.entries(EFFECTS).map(([id, e]) => ({ id, name: e.name, desc: e.desc, bake: !!e.bake, live: !!e.live, needsMedia: !!e.needsMedia,
    options: Object.fromEntries(Object.entries(e.options || {}).map(([k, o]) => [k, { label: o.label, type: o.type, def: o.def, choices: o.choices }])) }));
}

/** Record `seconds` of an effect into frames (for a GIF the controller can play by itself). */
function bake(id, w, h, P, { seconds = 6, fps = 15 } = {}) {
  const e = EFFECTS[id];
  if (!e || !e.bake) throw new Error('This effect can only run live from the panel');
  const st = e.init(w, h, P);
  const rgb = new Float32Array(w * h * 3), frames = [];
  const dt = 1 / fps;
  // Warm up so the GIF doesn't start from an empty screen.
  for (let i = 0; i < fps * 2; i++) e.draw(st, rgb, i * dt * P.speed, dt * P.speed, P, w, h);
  for (let i = 0; i < seconds * fps; i++) {
    e.draw(st, rgb, (fps * 2 + i) * dt * P.speed, dt * P.speed, P, w, h);
    frames.push({ rgb: Uint8Array.from(rgb, v => Math.max(0, Math.min(255, v))), ms: Math.round(1000 / fps) });
  }
  return frames;
}

module.exports = { EFFECTS, COUNTDOWNS, list, bake, drawText, textWidth, setTimeZone, FONT };
