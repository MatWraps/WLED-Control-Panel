// Layout-wide "big matrix" shows. The whole layout is treated as one canvas: every LED gets a canvas position from
// where its prop sits, a source paints the canvas each frame, and each controller is sent its pixels over DDP
// (UDP 4048). Controllers fall back to their own effects ~2.5 s after the stream stops (WLED realtime timeout).
// Sources: built-in effects, a master controller's live output, or a custom (Studio) frame animation.
// A playlist runner can step through saved presets.
const dgram = require('dgram');
const store = require('./store');
const wled = require('./wled');
const live = require('./live');
const backoff = require('./backoff');
const { ledPositions } = require('../public/shapes.js');
const Rooms = require('../public/rooms.js');

const DDP_PORT = 4048;
const FPS = 30;
const MAX_PER_PACKET = 480; // LEDs (1440 bytes) per DDP packet

// ---------- small helpers ----------
const clamp = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const fract = x => x - Math.floor(x);
function hsv(h, s, v) {
  h = fract(h);
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [r * 255, g * 255, b * 255];
}
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
}
function palette(P, x, sharp) { // blend through the palette colors, wrapping; sharp 0..1 narrows the blend
  const cols = P.palette, n = cols.length;
  const f = fract(x) * n, i = Math.floor(f);
  let k = f - i;
  if (sharp) { const w = Math.max(0.02, 1 - sharp); k = clamp((k - (1 - w)) / w); }
  const a = cols[i % n], b = cols[(i + 1) % n];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
const scaleC = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// ---------- built-in effects ----------
// fn(u, v, t, P, k) -> [r,g,b]; u = left..right, v = top..bottom, t = effect time (already scaled by speed),
// P.intensity 0..1 is the effect's "Intensity" knob (like WLED's second slider), k = LED number.
const EFFECTS = {
  'rainbow-sweep': { name: 'Rainbow sweep', intensity: 'Saturation', fn: (u, v, t, P) => hsv(u * P.scale * 0.5 - t * 0.15, 0.25 + 0.75 * P.intensity, 1) },
  'palette-wave': { name: 'Color wave', intensity: 'Sharpness', fn: (u, v, t, P) => palette(P, u * P.scale * 0.5 - t * 0.15, P.intensity) },
  'diagonal-stripes': { name: 'Candy stripes', intensity: 'Stripe width', fn: (u, v, t, P) => P.palette[Math.floor(fract((u + v) * P.scale * (3.5 - 3 * P.intensity) - t * 0.3) * P.palette.length)] },
  'wipe': { name: 'Color wipe', intensity: 'Softness', fn: (u, v, t, P) => { const x = t * 0.2, i = Math.floor(x), e = fract(x), soft = 0.005 + P.intensity * 0.4; const k = clamp((e - u) / soft + 0.5); const n = P.palette.length; return mix(P.palette[i % n], P.palette[(i + 1) % n], k); } },
  'spotlight': { name: 'Spotlight sweep', intensity: 'Beam width', fn: (u, v, t, P) => { const c = 0.5 + 0.55 * Math.sin(t * 0.8), d = Math.abs(u - c); return scaleC(P.palette[0], clamp(1 - d * (14 - 12 * P.intensity) / P.scale)); } },
  'plasma': { name: 'Plasma', intensity: 'Contrast', fn: (u, v, t, P) => { const s = P.scale * 4, tt = t * 0.6; const x = Math.sin(u * s + tt) + Math.sin(v * s * 0.8 - tt * 1.3) + Math.sin((u + v) * s * 0.6 + tt * 0.7); const c = palette(P, x / 6 + 0.5); const b = 1 - P.intensity * clamp(0.5 - Math.abs(x) / 3) * 1.6; return scaleC(c, clamp(b)); } },
  'ripple': { name: 'Ripples from center', intensity: 'Ring thickness', fn: (u, v, t, P) => { const d = Math.hypot(u - 0.5, (v - 0.5) * 0.7); return palette(P, d * P.scale * 2 - t * 0.4, 1 - P.intensity); } },
  'radar': { name: 'Radar sweep', intensity: 'Tail length', fn: (u, v, t, P) => { const a = (Math.atan2(v - 0.6, u - 0.5) / (2 * Math.PI) + 1 - t * 0.15); return scaleC(P.palette[0], Math.pow(fract(a), 1 + (1 - P.intensity) * 14)); } },
  'fire': { name: 'Fire (rising)', intensity: 'Flame height', fn: (u, v, t, P) => { const h = 1 - v; const n = noise(u * 6 * P.scale, h * 4 - t * 2.2) * 0.65 + noise(u * 13, h * 9 - t * 3.5) * 0.35; const heat = clamp(n * 1.5 - h * (2 - 1.7 * P.intensity) + 0.15); return heat < 0.33 ? [heat * 3 * 255, 0, 0] : heat < 0.66 ? [255, (heat - 0.33) * 3 * 200, 0] : [255, 200, (heat - 0.66) * 3 * 160]; } },
  'snowfall': { name: 'Snowfall', intensity: 'Amount of snow', fn: (u, v, t, P) => { let c = scaleC(P.palette[P.palette.length > 2 ? 2 : 0], 0.08); const layers = 1 + Math.round(P.intensity * 4); for (let L = 0; L < layers; L++) { const cols = 18 * P.scale * (L + 1); const col = Math.floor(u * cols); const sp = 0.12 + hash(col, L) * 0.18; const y = fract(hash(col, L + 7) + t * sp); const d = Math.abs(v - y) * cols * 0.6 + Math.abs(fract(u * cols) - 0.5); if (d < 0.6) c = [255, 255, 255].map(x => x * (1 - d / 0.6)); } return c; } },
  'sparkle': { name: 'Twinkle', intensity: 'Density', fn: (u, v, t, P, k) => { const cell = Math.floor(k); const ph = hash(cell, 3) * 6.28; const sharp = 2 + (1 - P.intensity) * 30; const s = Math.pow(Math.max(0, Math.sin(t * 2 * (0.5 + hash(cell, 5)) + ph)), sharp); const base = P.palette[cell % P.palette.length]; return scaleC(base, 0.15 + 0.85 * s); } },
  'bounce': { name: 'Bouncing ball', intensity: 'Ball size', fn: (u, v, t, P) => { const x = Math.abs(fract(t * 0.17) * 2 - 1), y = 1 - Math.abs(Math.sin(t * 1.3)); const d = Math.hypot(u - x, (v - y) * 0.6); return scaleC(palette(P, t * 0.1), clamp(1 - d * (16 - 13 * P.intensity) / P.scale)); } },
  'vertical-wave': { name: 'Rising bands', intensity: 'Sharpness', fn: (u, v, t, P) => palette(P, v * P.scale * 0.8 + t * 0.2, P.intensity) },
};

// ---------- sound-reactive effects (fed by PC audio frames) ----------
// A = { fft[16] 0..254, vol 0..1, bass 0..1, peaks: [ms timestamps], now }. These are drawn the moment a sound frame
// arrives and streamed over DDP, so there is no audio-sync hop on the controllers.
const band = (A, x) => (A.fft[Math.max(0, Math.min(15, Math.floor(x * 16)))] || 0) / 254;
const sinceBeat = A => (A.peaks.length ? A.now - A.peaks[A.peaks.length - 1] : 1e9);
const AUDIO_EFFECTS = {
  'snd-spectrum': { name: '♪ Spectrum bars', intensity: 'Background glow', audio: true, fn: (u, v, t, P, k, A) => {
    const h = band(A, u), y = 1 - v;
    const col = palette(P, u * 0.9 + t * 0.02);
    if (A.flat) return scaleC(col, Math.max(0.08 * P.intensity, Math.min(1, Math.pow(h, 0.7) * 1.1))); // each spot glows with its band
    return y <= h ? scaleC(col, 0.35 + 0.65 * (y / Math.max(0.05, h))) : scaleC(col, 0.04 * P.intensity * 2);
  } },
  'snd-vu': { name: '♪ VU meter (rises with volume)', intensity: 'Peak hold', audio: true, fn: (u, v, t, P, k, A) => {
    const y = A.flat ? Math.abs(u - 0.5) * 2 : 1 - v, lvl = A.vol; // flat layouts: grows out from the middle
    if (y > lvl) return Math.abs(y - A.hold) < 0.015 + 0.02 * P.intensity ? [255, 255, 255] : [0, 0, 0];
    return y < 0.6 ? [0, 220, 40] : y < 0.85 ? [255, 190, 0] : [255, 20, 0];
  } },
  'snd-ripple': { name: '♪ Beat ripples', intensity: 'Ring thickness', audio: true, fn: (u, v, t, P, k, A) => {
    const d = Math.hypot(u - 0.5, (v - 0.5) * 0.7);
    let c = [0, 0, 0];
    for (let i = Math.max(0, A.peaks.length - 4); i < A.peaks.length; i++) {
      const age = (A.now - A.peaks[i]) / 1000, r = age * 0.9 * P.speed;
      const w = 0.02 + 0.1 * P.intensity, x = 1 - Math.abs(d - r) / w;
      if (x > 0 && age < 2) { const col = P.palette[i % P.palette.length], f = x * Math.max(0, 1 - age / 2); c = [Math.max(c[0], col[0] * f), Math.max(c[1], col[1] * f), Math.max(c[2], col[2] * f)]; }
    }
    return c;
  } },
  'snd-pulse': { name: '♪ Whole-house pulse', intensity: 'Stays lit when quiet', audio: true, fn: (u, v, t, P, k, A) => {
    const beat = Math.exp(-sinceBeat(A) / 180);
    return scaleC(palette(P, t * 0.05 + u * 0.3), Math.min(1, 0.05 + 0.25 * P.intensity + A.vol * 0.7 + beat * 0.4));
  } },
  'snd-bass-flash': { name: '♪ Bass flash + treble sparkle', intensity: 'Sparkle amount', audio: true, fn: (u, v, t, P, k, A) => {
    const flash = Math.exp(-sinceBeat(A) / 140) * 0.8 + A.bass * 0.4;
    const base = scaleC(P.palette[0], Math.min(1, flash));
    const treble = (band(A, 0.75) + band(A, 0.9)) / 2;
    const sp = hash(Math.floor(k), Math.floor(A.now / 70)) < treble * 0.25 * (0.3 + P.intensity * 1.4);
    return sp ? P.palette[(Math.floor(k) % Math.max(1, P.palette.length - 1)) + (P.palette.length > 1 ? 1 : 0)] : base;
  } },
  'snd-freq-wave': { name: '♪ Frequency colors (bass left, treble right)', intensity: 'Contrast', audio: true, fn: (u, v, t, P, k, A) => {
    const b = band(A, u);
    return hsv(u * 0.8 + t * 0.02, 1, Math.min(1, Math.pow(b, 0.5 + P.intensity * 1.5) * 1.15));
  } },
};

// ---------- custom (Studio) effects ----------
// effect = { name, bg:[r,g,b], frames:[{ dur: seconds, fade: seconds, px: { "devId:ledIndex": [r,g,b] } }] }
// Frames play in order and loop; `fade` crossfades from the previous frame. Speed scales time.
function prepareCustom(effect) {
  const frames = (effect?.frames || []).filter(f => f && typeof f === 'object').map(f => ({
    dur: Math.max(0.05, Number(f.dur) || 1), fade: Math.max(0, Number(f.fade) || 0), px: f.px && typeof f.px === 'object' ? f.px : {},
  }));
  if (!frames.length) frames.push({ dur: 1, fade: 0, px: {} });
  const starts = []; let total = 0;
  for (const f of frames) { starts.push(total); total += f.dur; }
  const bg = Array.isArray(effect?.bg) ? effect.bg : [0, 0, 0];
  return { frames, starts, total, bg, name: effect?.name || 'Custom' };
}
function customColor(C, key, t) {
  const tt = ((t % C.total) + C.total) % C.total;
  let i = C.frames.length - 1;
  for (let j = 0; j < C.frames.length; j++) if (tt < C.starts[j] + C.frames[j].dur) { i = j; break; }
  const f = C.frames[i], cur = f.px[key] || C.bg;
  const into = tt - C.starts[i];
  if (f.fade > 0 && into < f.fade && C.frames.length > 1) {
    const prev = C.frames[(i - 1 + C.frames.length) % C.frames.length];
    return mix(prev.px[key] || C.bg, cur, into / f.fade);
  }
  return cur;
}

// ---------- native mode ----------
// Instead of streaming every pixel, "native" mode sends each controller the closest WLED built-in effect (by name, so
// it works across WLED versions) plus colors, speed and intensity. Each controller renders it itself and stretches it
// to however many LEDs it has, so the network only carries a few hundred bytes per change. The panel keeps the
// controllers' effect clocks in step by sending them all the same timebase ("tb").
// fx: WLED effect names to try in order. pal: use the show colors as a WLED gradient (false = the effect's own colors).
const NATIVE = {
  'rainbow-sweep': { fx: ['Rainbow', 'Colorloop'], pal: false },
  'palette-wave': { fx: ['Palette', 'Colorwaves'], pal: true },
  'diagonal-stripes': { fx: ['Running 2', 'Running', 'Railway'], pal: false },
  'wipe': { fx: ['Tri Wipe', 'Wipe'], pal: false },
  'spotlight': { fx: ['Scanner', 'Larson Scanner'], pal: false },
  'plasma': { fx: ['Plasma'], pal: true },
  'ripple': { fx: ['Ripple'], pal: true },
  'radar': { fx: ['Lighthouse', 'Sweep'], pal: false },
  'fire': { fx: ['Fire 2012', 'Fire Flicker'], pal: false },
  'snowfall': { fx: ['Drip', 'Rain'], pal: false, white: true },
  'sparkle': { fx: ['Twinklefox', 'Twinkle'], pal: true },
  'bounce': { fx: ['Bouncing Balls'], pal: true },
  'vertical-wave': { fx: ['Colorwaves', 'Palette'], pal: true },
};
const RESYNC_MS = 60e3; // re-send the shared timebase this often so controller clocks can't drift apart
let applyToDevices = null; // set by the server (it owns name lookup and segment expansion)
function setApplier(fn) { applyToDevices = fn; }
let skipIds = () => []; // controllers something else streams to on purpose (a matrix playing a picture): leave them be
function setSkip(fn) { skipIds = fn; }

/** Can this show run natively on the controllers? Returns the reason when it can't. */
function nativeSupport(opts) {
  if (opts.source === 'custom') return { ok: false, why: 'Your own Create effects are painted LED by LED across the layout, so they have to be streamed.' };
  if (opts.source === 'master') return { ok: false, why: 'Following a master copies its live picture to the others, so it has to be streamed.' };
  if (AUDIO_EFFECTS[opts.effect]) return { ok: false, why: 'The panel\'s ♪ sound effects are drawn on the panel, so they have to be streamed. For sound on the controllers themselves, use ♫ PC audio with "Native".' };
  if (!NATIVE[opts.effect]) return { ok: false, why: 'This effect has no WLED version yet.' };
  return { ok: true };
}

// Panel speed (0.05..4, 1 = normal) -> WLED speed (0..255, 128 = normal).
const toSx = sp => Math.max(1, Math.min(255, Math.round(255 * sp / (sp + 1))));
function nativeState(o) {
  const N = NATIVE[o.effect];
  const cols = o.palette.slice(0, 3).map(c => c.slice(0, 3).map(x => Math.round(x)));
  while (cols.length < 3) cols.push(cols[cols.length - 1] || [0, 0, 0]);
  const seg = { fxName: N.fx, sx: toSx(o.speed), ix: Math.round(o.intensity * 255), col: N.white ? [[255, 255, 255], cols[0], [0, 0, 0]] : cols };
  if (N.pal) seg.palName = o.palette.length > 1 ? '* Color Gradient' : '* Color 1';
  else seg.pal = 0;
  return { on: true, bri: Math.max(1, Math.round(o.brightness * 255)), live: false, udpn: { nn: true }, seg };
}

// "Which lights" in the Big show panel (issue #36): controllers left out of every Big show that doesn't name its own
// (indoor lights while the house outside runs a show). Kept as the left-out list so new controllers join by default.
function leftOut() {
  const ids = store.get().settings?.showSkip;
  return new Set(Array.isArray(ids) ? ids : []);
}
function setLeftOut(ids) {
  const known = new Set(store.lights().map(d => d.id));
  store.get().settings.showSkip = [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && known.has(id)))];
  store.save();
  return store.get().settings.showSkip;
}
// The controllers a show may use: the ones it was given (a scene aimed at certain lights), else every controller
// that isn't left out. null = all of them.
function allowedIds(o) {
  if (o.deviceIds) return o.deviceIds;
  const skip = leftOut();
  return skip.size ? store.lights().filter(d => !skip.has(d.id)).map(d => d.id) : null;
}
const NONE_LEFT = 'Every controller is switched off under "Which lights". Tick at least one to run a Big show.';

// Which controllers a native show goes to: the ones allowed, preferring the ones in the layout.
function nativeDevices(o) {
  const ids = allowedIds(o);
  const all = store.lights().filter(d => !ids || ids.includes(d.id)); // sound sources have no lights
  if (o.deviceIds) return all;
  const inLayout = new Set((store.getLayout()?.items || []).map(i => i.deviceId));
  const picked = all.filter(d => inLayout.has(d.id));
  return picked.length ? picked : all;
}

// Send every controller the same effect clock at the same moment. Tiny request, no reply body.
async function syncTimebase() {
  if (!S.running || S.opts?.run !== 'native') return;
  const tb = (Date.now() - S.startedAt) >>> 0;
  await Promise.all(S.native.map(n => (n.ok && !backoff.held(n.dev.id) ? wled.request(n.dev.ip, '/json/state', { method: 'POST', body: { tb, udpn: { nn: true } }, retries: 1 }).catch(e => { S.lastError = `${n.dev.name}: ${e.message}`; }) : null)));
  S.lastSync = Date.now();
}

async function applyNative(o) {
  if (!applyToDevices) throw new Error('Native mode is not ready');
  const devs = nativeDevices(o);
  if (!devs.length) throw new Error('No controllers to run it on');
  // Controllers another app is streaming to are left alone (sending them a state would interrupt that show).
  // They join in when the other app stops (see rejoin()).
  const free = devs.filter(d => !backoff.held(d.id));
  const results = free.length ? await applyToDevices(free.map(d => d.id), nativeState(o)) : [];
  S.native = devs.map(d => {
    if (backoff.held(d.id)) return { dev: d, ok: false, held: true, error: 'waiting: another app is streaming to it' };
    const r = results.find(x => x.id === d.id) || {}; return { dev: d, ok: !!r.ok, error: r.error || null };
  });
  const bad = S.native.filter(n => !n.ok && !n.held);
  S.lastError = bad.length ? `${bad.map(n => n.dev.name).join(', ')} did not answer` : null;
}

// ---------- engine ----------
Object.assign(EFFECTS, AUDIO_EFFECTS);

const S = {
  audio: { fft: new Array(16).fill(0), vol: 0, bass: 0, hold: 0, peaks: [], now: 0, at: 0 },
  running: false, opts: null, timer: null, sock: null, targets: [], frame: 0, startedAt: 0, lastError: null,
  sentPackets: 0, masterFrame: null, unsubMaster: null, refreshTimer: null, phase: 0, lastTick: 0, custom: null,
  playlist: null, // { pl, order, pos, timer, until }
  native: [], lastSync: 0, syncTimer: null,
};

// Another app started or stopped streaming to a controller (see backoff.js).
backoff.onChange(async (what, id) => {
  if (!S.running || S.opts?.run !== 'native') return;
  const n = S.native.find(x => x.dev.id === id);
  if (!n) return;
  if (what === 'hold') { Object.assign(n, { held: true }); return; }
  // The other app stopped: this controller joins the native show now, on the same clock as the rest.
  n.held = false;
  try {
    const [r] = await applyToDevices([id], nativeState(S.opts));
    Object.assign(n, { ok: !!r?.ok, error: r?.error || null });
    if (n.ok) await wled.request(n.dev.ip, '/json/state', { method: 'POST', body: { tb: (Date.now() - S.startedAt) >>> 0, udpn: { nn: true } }, retries: 1 });
  } catch (e) { Object.assign(n, { ok: false, error: e.message }); }
});

function hostOf(ip) { return ip.replace(/^https?:\/\//, '').replace(/:\d+$/, ''); }

// Every LED in the layout with a canvas position. Used for shows and for the Studio painter.
async function layoutLeds({ view = 'front', exclude = null, deviceIds = null } = {}) {
  const layout = store.getLayout();
  if (!layout?.items?.length) throw new Error('Place your props in the Layout first');
  const devices = store.lights().filter(d => d.id !== exclude && (!deviceIds || deviceIds.includes(d.id)));
  const targets = [];
  const offline = [], heldDevs = []; // for the screen: which controllers didn't join, and why
  let heldSkipped = 0;
  for (const d of devices) {
    const items = layout.items.filter(i => i.deviceId === d.id);
    if (!items.length) continue;
    if (backoff.held(d.id)) { heldSkipped = (heldSkipped || 0) + 1; heldDevs.push(d); continue; } // another app is streaming to it
    let st, info;
    try { [st, info] = await Promise.all([wled.request(d.ip, '/json/state'), wled.request(d.ip, '/json/info')]); }
    catch (e) { offline.push({ dev: d, error: e.message }); continue; } // offline
    const total = info.leds?.count || d.ledCount || 0;
    const leds = [];
    for (const it of items) {
      const seg = (st.seg || []).find(s => s.id === it.segId);
      if (!seg) continue;
      const n = Math.max(0, seg.stop - seg.start);
      const pts = ledPositions(it, n);
      for (let k = 0; k < n; k++) leds.push({ index: seg.start + k, p: pts[k], key: `${d.id}:${seg.start + k}` });
    }
    if (!leds.length) continue;
    targets.push({ dev: d, total, leds, buf: Buffer.alloc(total * 3), host: hostOf(d.ip), port: d.ddpPort || DDP_PORT, seq: 0 });
  }
  targets.offline = offline; targets.heldDevs = heldDevs;
  if (!targets.length) throw new Error(heldSkipped ? 'Another app (xLights, FPP or similar) is streaming to these controllers right now. The panel is giving way until it stops.' : 'No reachable controllers with props in the layout');
  const all = targets.flatMap(t => t.leds);
  // Indoor views (floor by floor, around the room) come from public/rooms.js; front and top are plain projections.
  const uv = Rooms.mapUV(view, layout, all.map(l => l.p));
  const get = view === 'top' ? p => [p.x, p.z] : p => [p.x, -p.y];
  const xs = uv ? [0, 1] : all.map(l => get(l.p)[0]), ys = uv ? [0, 1] : all.map(l => get(l.p)[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = Math.max(0.01, maxX - minX), h = Math.max(0.01, maxY - minY);
  let k = 0;
  for (const t of targets) for (const l of t.leds) { const [x, y] = uv ? uv[k] : get(l.p); l.u = (x - minX) / w; l.v = (y - minY) / h; l.k = k++; }
  // "Flat" layouts (a roofline, props all at one height, a ceiling run) have no real up/down, so effects that draw
  // bars upward (spectrum, VU) would leave most LEDs dark. Those effects switch to working along the length instead.
  const mid = all.filter(l => l.v > 0.15 && l.v < 0.85).length / all.length;
  targets.flat = h / w < 0.2 || mid < 0.3;
  return targets;
}
const buildTargets = opts => layoutLeds({ view: opts.view, exclude: opts.masterId, deviceIds: allowedIds(opts) });

function sampleMaster(u, v) {
  const f = S.masterFrame;
  if (!f) return [0, 0, 0];
  const n = f.rgb.length / 3;
  let i;
  if (f.w && f.h) { const x = Math.min(f.w - 1, Math.floor(u * f.w)), y = Math.min(f.h - 1, Math.floor(v * f.h)); i = y * f.w + x; }
  else i = Math.min(n - 1, Math.floor(u * n)); // a 1D strip is stretched left to right across the layout
  return [f.rgb[i * 3], f.rgb[i * 3 + 1], f.rgb[i * 3 + 2]];
}

function sendDDP(t) {
  const total = t.total;
  for (let off = 0; off < total; off += MAX_PER_PACKET) {
    const count = Math.min(MAX_PER_PACKET, total - off);
    const last = off + count >= total;
    const pkt = Buffer.alloc(10 + count * 3);
    pkt[0] = 0x40 | (last ? 0x01 : 0);   // version 1, PUSH on the last packet of the frame
    pkt[1] = (t.seq = (t.seq % 15) + 1); // sequence 1..15
    pkt[2] = 0x0b;                       // RGB, 8 bits per channel
    pkt[3] = 0x01;                       // default output device
    pkt.writeUInt32BE(off * 3, 4);       // byte offset
    pkt.writeUInt16BE(count * 3, 8);
    t.buf.copy(pkt, 10, off * 3, (off + count) * 3);
    S.sock.send(pkt, t.port, t.host, err => { if (err) S.lastError = err.message; });
    S.sentPackets++;
  }
}

function tick() {
  const o = S.opts;
  const now = Date.now();
  const dt = Math.min(0.25, (now - S.lastTick) / 1000);
  S.lastTick = now;
  S.phase += dt * o.speed; // accumulate so speed changes never jump the animation
  const t = S.phase;
  const fx = EFFECTS[o.effect] || EFFECTS['rainbow-sweep'];
  const bri = o.brightness;
  const A = S.audio;
  if (fx.audio) { A.now = now; A.flat = !!S.targets.flat; if (now - A.at > 1500) { A.fft.fill(0); A.vol = 0; A.bass = 0; } A.hold = Math.max(A.vol, A.hold - dt * 0.35); }
  S.lastTickAt = now;
  for (const tg of S.targets) {
    if (backoff.held(tg.dev.id)) continue; // giving way to another app
    for (const l of tg.leds) {
      const c = o.source === 'master' ? sampleMaster(l.u, l.v)
        : o.source === 'custom' ? customColor(S.custom, l.key, t)
          : fx.fn(l.u, l.v, t, o, l.k, A);
      const j = l.index * 3;
      if (j + 2 < tg.buf.length) { tg.buf[j] = c[0] * bri; tg.buf[j + 1] = c[1] * bri; tg.buf[j + 2] = c[2] * bri; }
    }
    sendDDP(tg);
  }
  S.frame++;
}

const num = (x, d) => (x == null || x === '' || Number.isNaN(Number(x)) ? d : Number(x));
function normalise(opts) {
  const pal = Array.isArray(opts.palette) && opts.palette.length ? opts.palette.filter(c => Array.isArray(c) && c.length >= 3) : null;
  const source = ['master', 'custom'].includes(opts.source) ? opts.source : 'builtin';
  return {
    source,
    effect: EFFECTS[opts.effect] ? opts.effect : 'rainbow-sweep',
    masterId: source === 'master' ? opts.masterId : null,
    customId: source === 'custom' ? (opts.customId || null) : null,
    custom: source === 'custom' && opts.custom && typeof opts.custom === 'object' ? opts.custom : null, // unsaved draft
    view: ['top', 'floors', 'around'].includes(opts.view) ? opts.view : 'front',
    speed: Math.max(0, Math.min(5, num(opts.speed, 1))),
    intensity: clamp(num(opts.intensity, 0.5)),
    scale: Math.max(0.1, Math.min(8, num(opts.scale, 1))),
    brightness: clamp(num(opts.brightness, 1)),
    palette: pal && pal.length ? pal : [[255, 0, 0], [0, 200, 0], [255, 255, 255]],
    paletteId: typeof opts.paletteId === 'string' ? opts.paletteId.slice(0, 60) : null,
    deviceIds: Array.isArray(opts.deviceIds) && opts.deviceIds.length ? opts.deviceIds : null,
    // mode: what was asked for ('native' | 'stream' | 'auto'); run: what actually happens. Saved presets from before
    // native mode existed have no mode and keep streaming, exactly as they were made.
    mode: ['native', 'stream', 'auto'].includes(opts.mode) ? opts.mode : 'stream',
  };
}
function resolveRun(o) {
  const sup = nativeSupport(o);
  o.run = o.mode !== 'stream' && sup.ok ? 'native' : 'stream';
  o.whyStream = o.mode !== 'stream' && !sup.ok ? sup.why : null;
  return o;
}

function resolveCustom(opts) {
  if (opts.custom) return prepareCustom(opts.custom);
  const fx = (store.get().studio?.effects || []).find(e => e.id === opts.customId);
  if (!fx) throw new Error('Pick one of your effects');
  return prepareCustom(fx);
}

function stopStream() {
  clearInterval(S.timer); clearInterval(S.refreshTimer); clearInterval(S.syncTimer);
  S.timer = S.refreshTimer = S.syncTimer = null;
  S.native = [];
  if (S.unsubMaster) { S.unsubMaster(); S.unsubMaster = null; }
  S.masterFrame = null;
  if (S.sock) { try { S.sock.close(); } catch { /* closed */ } S.sock = null; }
  const was = S.running;
  S.running = false;
  return was;
}

async function start(rawOpts, { keepPlaylist = false } = {}) {
  if (!keepPlaylist) stopPlaylist();
  const wasStreaming = S.running && S.opts?.run === 'stream' ? S.targets.map(t => t.dev) : [];
  stopStream();
  const opts = resolveRun(normalise(rawOpts || {}));
  const allowed = allowedIds(opts);
  if (allowed && !allowed.length) throw new Error(NONE_LEFT);
  if (opts.run === 'native') {
    S.opts = opts; S.custom = null; S.targets = [];
    S.running = true; S.startedAt = S.lastTick = Date.now(); S.phase = 0; S.frame = 0; S.sentPackets = 0; S.lastError = null;
    try { await applyNative(opts); } catch (e) { S.running = false; throw e; }
    if (!S.native.some(n => n.ok || n.held)) { S.running = false; S.native = []; throw new Error('None of the controllers answered'); }
    // Controllers the old stream drove but the native show doesn't: hand them back to their own effect now.
    const now = new Set(S.native.map(n => n.dev.id));
    wasStreaming.filter(d => !now.has(d.id)).forEach(d => wled.request(d.ip, '/json/state', { method: 'POST', body: { live: false } }).catch(() => {}));
    await syncTimebase();
    S.syncTimer = setInterval(() => syncTimebase().catch(() => {}), RESYNC_MS);
    return { ...status(), results: nativeResults() };
  }
  S.custom = opts.source === 'custom' ? resolveCustom(opts) : null;
  if (opts.source === 'master') {
    const m = store.getDevice(opts.masterId);
    if (!m) throw new Error('Pick a master controller');
    S.unsubMaster = live.subscribe(m, msg => { if (msg.rgb) S.masterFrame = { w: msg.w, h: msg.h, rgb: Buffer.from(msg.rgb, 'base64') }; });
  }
  S.targets = await buildTargets(opts);
  S.opts = opts;
  S.sock = dgram.createSocket('udp4');
  S.sock.on('error', e => { S.lastError = e.message; });
  S.running = true; S.startedAt = S.lastTick = Date.now(); S.phase = 0; S.frame = 0; S.sentPackets = 0; S.lastError = null;
  S.timer = setInterval(tick, 1000 / FPS);
  S.refreshTimer = setInterval(async () => { try { S.targets = await buildTargets(S.opts); } catch (e) { S.lastError = e.message; } }, 10000);
  return { ...status(), results: streamResults(S.targets) };
}

// Per-controller results for the screen ("which ones changed, which didn't"). Native: did the controller take the
// effect. Streamed: the pictures go out over UDP with no reply, so it's whether the controller answered when the
// show read its LEDs (one that didn't is left out until it answers again; the show re-reads every 10 seconds).
const nativeResults = () => S.native.map(n => ({ id: n.dev.id, name: n.dev.name, ok: !!n.ok || !!n.held, ...(n.held ? { waiting: true } : {}), ...(n.ok || n.held ? {} : { error: n.error }) }));
function streamResults(targets, ids = null) {
  const out = [
    ...targets.map(t => ({ id: t.dev.id, name: t.dev.name, ok: true })),
    ...(targets.heldDevs || []).map(d => ({ id: d.id, name: d.name, ok: true, waiting: true })),
    ...(targets.offline || []).map(o => ({ id: o.dev.id, name: o.dev.name, ok: false, error: o.error })),
  ];
  return ids ? out.filter(r => ids.includes(r.id)) : out;
}

// "Retry failed": try again on just these controllers, without restarting the show on the others.
async function retry(ids) {
  if (!S.running) throw new Error('No show is running');
  if (S.opts.run === 'native') {
    const want = S.native.filter(n => ids.includes(n.dev.id) && !backoff.held(n.dev.id));
    const res = want.length ? await applyToDevices(want.map(n => n.dev.id), nativeState(S.opts)) : [];
    for (const n of want) {
      const r = res.find(x => x.id === n.dev.id) || {};
      Object.assign(n, { ok: !!r.ok, error: r.ok ? null : r.error || 'Did not answer.' });
    }
    const bad = S.native.filter(n => !n.ok && !n.held);
    S.lastError = bad.length ? `${bad.map(n => n.dev.name).join(', ')} did not answer` : null;
    await syncTimebase(); // the ones that came back join on the same clock
    return nativeResults().filter(r => ids.includes(r.id));
  }
  try { S.targets = await buildTargets(S.opts); } catch (e) { S.lastError = e.message; }
  return streamResults(S.targets, ids);
}

function update(rawOpts) {
  if (!S.running) throw new Error('No show is running');
  const merged = resolveRun(normalise({ ...S.opts, ...rawOpts, palette: rawOpts.palette || S.opts.palette }));
  if (merged.run !== S.opts.run) return start({ ...merged, mode: merged.mode }, { keepPlaylist: true }); // switched native <-> streamed
  if (merged.run === 'native') {
    S.opts = merged;
    return applyNative(merged).then(status);
  }
  const viewChanged = merged.view !== S.opts.view;
  if (merged.source === 'custom' && (rawOpts.custom || rawOpts.customId)) {
    try { S.custom = resolveCustom(merged); } catch (e) { S.lastError = e.message; }
  }
  S.opts = merged;
  if (viewChanged) buildTargets(merged).then(t => { S.targets = t; }).catch(e => { S.lastError = e.message; });
  return status();
}

// ---------- playlists ----------
// pl = { id, name, entries:[{ presetId, dur: seconds }], loop, shuffle }; presets live in store studio.presets.
function stopPlaylist() {
  if (S.playlist) { clearTimeout(S.playlist.timer); S.playlist = null; }
}
async function playEntry() {
  const P = S.playlist;
  if (!P) return;
  if (P.pos >= P.order.length) {
    if (!P.pl.loop) { stopPlaylist(); stopStream(); return; }
    P.pos = 0;
    if (P.pl.shuffle) P.order = shuffled(P.order);
  }
  const entry = P.pl.entries[P.order[P.pos]];
  const preset = (store.get().studio?.presets || []).find(p => p.id === entry.presetId);
  const dur = Math.max(2, Number(entry.dur) || 30);
  P.current = { index: P.order[P.pos], name: preset?.name || '(missing preset)', dur };
  P.until = Date.now() + dur * 1000;
  P.pos++;
  if (preset) { try { await start(preset.opts || {}, { keepPlaylist: true }); } catch (e) { S.lastError = e.message; } }
  if (S.playlist === P) P.timer = setTimeout(playEntry, dur * 1000);
}
function shuffled(a) { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
async function playPlaylist(pl) {
  if (!pl?.entries?.length) throw new Error('This playlist is empty');
  stopPlaylist();
  const order = pl.entries.map((_, i) => i);
  S.playlist = { pl, order: pl.shuffle ? shuffled(order) : order, pos: 0, timer: null, until: 0, current: null };
  await playEntry();
  return status();
}
async function skip() {
  if (!S.playlist) throw new Error('No playlist is playing');
  clearTimeout(S.playlist.timer);
  await playEntry();
  return status();
}

// Called for every PC audio frame. Sound effects are redrawn right away (up to ~90 fps) instead of waiting for the
// next 30 fps tick, which keeps the lights tight to the music.
function audioFrame(f) {
  const A = S.audio, now = Date.now();
  A.fft = Array.isArray(f.fft) ? f.fft.slice(0, 16).map(x => Number(x) || 0) : A.fft;
  A.vol = Math.max(0, Math.min(1, (Number(f.smth) || 0) / 255));
  A.bass = (A.fft[0] + A.fft[1] + A.fft[2]) / (3 * 254);
  if (f.peak) { A.peaks.push(now); if (A.peaks.length > 8) A.peaks.shift(); }
  A.at = now;
  if (S.running && S.opts?.run === 'stream' && S.opts?.source === 'builtin' && EFFECTS[S.opts.effect]?.audio && now - (S.lastTickAt || 0) > 11) {
    try { tick(); } catch (e) { S.lastError = e.message; }
  }
}

function stop() {
  stopPlaylist();
  const native = S.running && S.opts?.run === 'native';
  // A native show leaves each controller running its effect (nothing to "stop" on the network); a stream stops and the
  // controllers go back to their own effect after WLED's realtime timeout.
  return { stopped: stopStream(), native };
}

// Bytes per second the running stream puts on the network (DDP header + 3 bytes per LED, every frame).
function streamRate() {
  if (!S.running || S.opts?.run !== 'stream') return 0;
  return S.targets.filter(t => !backoff.held(t.dev.id)).reduce((a, t) => a + (t.total * 3 + Math.ceil(t.total / MAX_PER_PACKET) * (10 + 28)), 0) * FPS;
}

function status() {
  const P = S.playlist;
  return {
    running: S.running, opts: S.opts && { ...S.opts, custom: S.opts.custom ? true : null }, fps: FPS,
    run: S.running ? S.opts.run : null, whyStream: S.opts?.whyStream || null,
    native: S.native.map(n => ({ id: n.dev.id, name: n.dev.name, ok: n.ok, held: !!n.held || backoff.held(n.dev.id), error: n.error })),
    lastSync: S.lastSync || null, bytesPerSec: streamRate(),
    nativeEffects: Object.keys(NATIVE), frames: S.frame, packets: S.sentPackets, lastError: S.lastError,
    targets: S.targets.map(t => ({ id: t.dev.id, name: t.dev.name, leds: t.leds.length, held: backoff.held(t.dev.id) })),
    effects: Object.fromEntries(Object.entries(EFFECTS).map(([k, e]) => [k, e.name])),
    intensityLabels: Object.fromEntries(Object.entries(EFFECTS).map(([k, e]) => [k, e.intensity])),
    customName: S.custom?.name || null,
    masterLive: !!S.masterFrame,
    audioEffects: Object.keys(AUDIO_EFFECTS),
    soundLive: Date.now() - S.audio.at < 1500,
    flatLayout: !!S.targets?.flat,
    leftOut: [...leftOut()],
    playlist: P ? { id: P.pl.id, name: P.pl.name, current: P.current, remaining: Math.max(0, Math.round((P.until - Date.now()) / 1000)), loop: !!P.pl.loop, shuffle: !!P.pl.shuffle } : null,
  };
}

// Change "Which lights". A running show that uses the panel-wide choice picks it up straight away.
async function setLights(skipIds) {
  const prev = JSON.stringify(store.get().settings?.showSkip || []);
  const saved = setLeftOut(skipIds);
  if (S.running && !S.opts.deviceIds && JSON.stringify(saved) !== prev) {
    if (allowedIds(S.opts)?.length === 0) { stop(); return { ...status(), note: NONE_LEFT }; }
    // Streamed: controllers taken out stop getting pictures and go back to their own effect in a few seconds.
    // Native: they keep the effect they were given until something else changes them, as after Stop.
    return start(S.opts, { keepPlaylist: !!S.playlist });
  }
  return status();
}

module.exports = { setLights, retry, setApplier, setSkip, nativeSupport, nativeState, syncTimebase, NATIVE, streamRate, audioFrame, start, stop, update, status, playPlaylist, skip, layoutLeds, prepareCustom, customColor, EFFECTS, _S: S };
