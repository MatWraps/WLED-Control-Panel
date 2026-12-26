// Matrix panels: pictures, GIFs and extra 2D effects on one WLED controller set up as a 2D matrix.
//
// Two ways to show a picture, like Big shows (2.3.0):
//  - native:   the panel fits the picture to the matrix, saves it as a small GIF on the controller (WLED's file system)
//              and turns on WLED's "Image" effect, which plays it by itself. Nothing more crosses the WiFi, and it keeps
//              playing when the panel is closed. Needs WLED 0.15 or newer on an ESP32 (the GIF player isn't in ESP8266
//              builds) and room on the controller.
//  - streamed: the panel plays the picture itself and sends the pixels over DDP (~30 times a second for effects,
//              once per GIF frame for pictures). Works on any WLED with a matrix, but the panel has to stay on.
// "Auto" picks native when it can and says why when it can't. The panel's own matrix effects (clock, countdown...)
// are always streamed; the loop-able ones can be recorded into a GIF and then run natively.
const dgram = require('dgram');
const crypto = require('crypto');
const store = require('./store');
const wled = require('./wled');
const media = require('./media');
const mfx = require('./matrixfx');
const GIF = require('../public/gif.js');

const DDP_PORT = 4048, MAX_PER_PACKET = 480, FPS = 30;
let applyToDevices = null; // set by the server (resolves effect names, remembers state)
let isHeld = () => false;  // set by the server: giving way to another app on this controller?
function setup({ applier, held }) { if (applier) applyToDevices = applier; if (held) isHeld = held; }

// ---------- what a controller can do ----------
// WLED 2D effect metadata: /json/fxdata, 4th ';' part has '2' for 2D, v/f for sound.
const fxCache = new Map();
async function effectInfo(dev) {
  const hit = fxCache.get(dev.id);
  if (hit && Date.now() - hit.at < 30 * 60e3) return hit;
  const [names, data] = await Promise.all([wled.request(dev.ip, '/json/eff', { timeout: 8000 }), wled.request(dev.ip, '/json/fxdata', { timeout: 10000 }).catch(() => null)]);
  const out = { at: Date.now(), names, data: Array.isArray(data) ? data : null };
  if (out.data) fxCache.set(dev.id, out);
  return out;
}

// Friendly words for WLED's 2D effects (names from WLED 0.15 / 16). Unknown ones still show, under "More".
const FX2D = {
  'Nature & fire': { Firenoise: 'Flames licking upward', 'Polar Lights': 'Northern lights curtains', Waverly: 'Rolling hills of light', 'Sun Radiation': 'A glowing, rippling sun', Noise2D: 'Drifting clouds of color', 'Black Hole': 'Stars circling a black hole', Drift: 'Colors drifting around the center', 'Drift Rose': 'A slowly turning flower', 'PS Fire': 'Particle fire', 'PS Volcano': 'A volcano spitting sparks', 'PS Waterfall': 'Falling water particles', 'PS Fuzzy Noise': 'Soft moving noise', 'PS Galaxy': 'A spinning galaxy' },
  'Patterns & plasma': { Metaballs: 'Glowing blobs that merge', Hiphotic: 'Hypnotic swirling plasma', 'Distortion Waves': 'Warped rainbow waves', 'Plasma Ball': 'A plasma globe', Julia: 'A morphing fractal', Tartan: 'Moving plaid', Frizzles: 'Tangled light threads', 'Squared Swirl': 'Square spirals', Soap: 'Soap-bubble film colors', 'Waving Cell': 'Rippling cells', Colored: 'Color bursts', 'Colored Bursts': 'Lines bursting from the center', Lissajous: 'Looping curve drawings', Sindots: 'Dots dancing on sine waves', '2D Wave': 'Sweeping waves', Octopus: 'Tentacle tunnel', Pulser: 'A pulsing wave line' },
  'Shapes & motion': { DNA: 'Twisting DNA strands', 'DNA Spiral': 'A spiral of DNA', 'Game Of Life': 'Cells live and die (Conway)', Matrix: 'Digital rain', 'Crazy Bees': 'Bees buzzing to flowers', 'Ghost Rider': 'A ghost trail flying around', Blobs: 'Bubbles floating up', Spaceships: 'Ships zipping across', Akemi: 'A dancing cartoon face', 'PS Fireworks': 'Particle fireworks', 'PS Vortex': 'A swirling vortex', 'PS Ballpit': 'Balls bouncing in a box', 'PS Box': 'Particles sloshing in a box', 'PS Attractor': 'Particles orbiting a point', 'PS Impact': 'Meteors hitting the ground', 'PS Pinball': 'Pinball' },
  'Text & pictures': { 'Scrolling Text': 'Your text (the segment name) scrolling', Image: 'Plays a GIF saved on the controller' },
};
const DESC = Object.fromEntries(Object.entries(FX2D).flatMap(([cat, m]) => Object.entries(m).map(([n, d]) => [n.toLowerCase(), { cat, d }])));
const clean = n => String(n).replace(/@.*$/, '').trim();

/** WLED's own 2D effects on this controller, grouped, with a line of what each looks like. */
async function effects2d(dev) {
  const fx = await effectInfo(dev);
  const out = [];
  fx.names.forEach((raw, i) => {
    const name = clean(raw);
    if (!name || name === 'RSVD' || name === '-') return;
    const flags = fx.data ? String(fx.data[i] || '').split(';')[3] || '' : '';
    const known = DESC[name.toLowerCase()];
    const is2d = fx.data ? flags.includes('2') : !!known;
    if (!is2d || name === 'Image') return; // Image is driven from the Pictures list
    const sound = /[vf]/.test(flags);
    out.push({ i, name, desc: known?.d || '', cat: sound ? 'Sound reactive' : known?.cat || 'More 2D effects', sound });
  });
  const order = ['Nature & fire', 'Patterns & plasma', 'Shapes & motion', 'Text & pictures', 'Sound reactive', 'More 2D effects'];
  out.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || a.name.localeCompare(b.name));
  return { effects: out, source: fx.data ? 'fxdata' : 'names' };
}

/** Matrix size, the segment pictures go to, and whether native GIF playback works here. */
async function describe(dev) {
  const [info, state] = await Promise.all([wled.request(dev.ip, '/json/info'), wled.request(dev.ip, '/json/state')]);
  const mx = info.leds?.matrix;
  const segs = state.seg || [];
  const seg = segs.find(s => s.id === (state.mainseg ?? 0)) || segs[0] || null;
  const segW = seg ? seg.stop - seg.start : 0, segH = seg && seg.stopY !== undefined ? seg.stopY - (seg.startY || 0) : 1;
  dev.matrix = mx ? { w: mx.w, h: mx.h } : null;
  // Someone changed the effect or picture in WLED (or another part of the panel): the native picture isn't playing any more.
  const pl = P.get(dev.id);
  if (pl?.run === 'native' && seg && seg.n !== pl.file) P.delete(dev.id);
  const fsFree = info.fs ? Math.max(0, (info.fs.t - info.fs.u) * 1024) : null;
  let names = [];
  try { names = (await effectInfo(dev)).names.map(clean); } catch { /* busy */ }
  const hasImage = names.includes('Image');
  const why = !mx ? 'Set the controller up as a 2D matrix in WLED first (Config > 2D Configuration).'
    : /8266/.test(String(info.arch)) ? 'ESP8266 controllers can\'t play GIFs by themselves. Pictures are streamed from the panel.'
      : !hasImage ? 'This WLED version can\'t play GIFs by itself (needs WLED 0.15 or newer, ESP32). Pictures are streamed from the panel.' : null;
  return {
    id: dev.id, name: dev.name, w: mx?.w || 0, h: mx?.h || 0, isMatrix: !!mx,
    seg: seg ? { id: seg.id, w: segW, h: segH, name: seg.n || '' } : null,
    native: { ok: !why, why }, fs: info.fs ? { used: info.fs.u * 1024, total: info.fs.t * 1024, free: fsFree } : null,
    arch: info.arch, ver: info.ver, playing: status(dev.id),
  };
}

// ---------- files on the controller ----------
async function listFiles(dev) {
  const base = dev.ip.startsWith('http') ? dev.ip : `http://${dev.ip}`;
  for (const q of ['/edit?func=list', '/edit?list=/']) {
    try {
      const r = await fetch(base + q, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) continue;
      const list = await r.json();
      if (Array.isArray(list)) return list.map(f => ({ name: String(f.name || '').replace(/^\//, ''), size: f.size || 0 })).filter(f => /\.gif$/i.test(f.name));
    } catch { /* try the older form */ }
  }
  return null; // this WLED can't list its files
}
async function deleteFile(dev, name) {
  if (!/^[\w.\- ]+\.gif$/i.test(name)) throw new Error('Only GIF files can be deleted from here');
  const base = dev.ip.startsWith('http') ? dev.ip : `http://${dev.ip}`;
  // WLED 16.1+ refuses a delete that doesn't say where it comes from (protection against websites forging requests).
  // The controller's own address counts as trusted, like when its own file editor asks. Older versions ignore the header.
  const headers = { Origin: new URL(base).origin };
  let r = await fetch(`${base}/edit?func=delete&path=${encodeURIComponent('/' + name)}`, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!r || !r.ok) r = await fetch(`${base}/edit?path=${encodeURIComponent('/' + name)}`, { method: 'DELETE', headers, signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!r || !r.ok) throw new Error(r?.status === 401 ? 'The controller has a settings PIN; unlock it in WLED first' : 'The controller didn\'t delete it');
  return { ok: true };
}
async function uploadGif(dev, name, bytes) {
  const base = dev.ip.startsWith('http') ? dev.ip : `http://${dev.ip}`;
  const fd = new FormData();
  fd.append('data', new Blob([bytes], { type: 'image/gif' }), '/' + name);
  const r = await fetch(base + '/upload', { method: 'POST', body: fd, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status === 401 ? 'The controller has a settings PIN; unlock it in WLED first' : `upload failed (HTTP ${r.status})`);
}

// File names: "<name>-<6 hex>.gif", 32 characters at most (WLED segment names hold 32). The hex part changes when
// the picture or its fit changes, so WLED (which only reloads when the name changes) always shows the new one.
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'picture';
const PANEL_FILE = /^(.+)-[0-9a-f]{6}\.gif$/;

// ---------- players ----------
// One player per controller. kind 'media' (a library picture) or 'fx' (a panel effect); run 'native' | 'stream'.
const P = new Map();
let sock = null;
function socket() { if (!sock) { sock = dgram.createSocket('udp4'); sock.on('error', () => {}); } return sock; }
const hostOf = ip => ip.replace(/^https?:\/\//, '').replace(/:\d+$/, '');

function sendDDP(pl) {
  const buf = pl.out, total = buf.length / 3;
  for (let off = 0; off < total; off += MAX_PER_PACKET) {
    const count = Math.min(MAX_PER_PACKET, total - off), last = off + count >= total;
    const pkt = Buffer.alloc(10 + count * 3);
    pkt[0] = 0x40 | (last ? 1 : 0); pkt[1] = (pl.seq = (pl.seq % 15) + 1); pkt[2] = 0x0b; pkt[3] = 0x01;
    pkt.writeUInt32BE(off * 3, 4); pkt.writeUInt16BE(count * 3, 8);
    buf.copy(pkt, 10, off * 3, (off + count) * 3);
    socket().send(pkt, pl.port, pl.host, err => { if (err) pl.error = err.message; });
    pl.packets++;
  }
  pl.lastSend = Date.now();
}

function streamTick(pl) {
  if (isHeld(pl.dev.id)) return; // another app is playing a show here: stay out of its way
  const now = Date.now(), dt = Math.min(0.25, (now - pl.lastTick) / 1000);
  pl.lastTick = now;
  pl.t += dt * pl.speed;
  if (pl.kind === 'fx') {
    pl.fx.draw(pl.state, pl.canvas, pl.t, dt * pl.speed, pl.params, pl.w, pl.h);
    for (let i = 0; i < pl.canvas.length; i++) pl.out[i] = Math.max(0, Math.min(255, pl.canvas[i]));
    return sendDDP(pl);
  }
  // Pictures: step frames by their own timing; resend at least every 0.5 s so WLED stays in realtime mode.
  let changed = false;
  if (pl.frames.length > 1) {
    pl.left -= dt * 1000 * pl.speed;
    while (pl.left <= 0) { pl.fi = (pl.fi + 1) % pl.frames.length; pl.left += Math.max(20, pl.frames[pl.fi].ms); changed = true; }
  }
  if (changed || !pl.lastSend || now - pl.lastSend > 500) { pl.out.set(pl.frames[pl.fi].rgb); sendDDP(pl); }
}

function stopPlayer(id, { release = true } = {}) {
  const pl = P.get(id);
  if (!pl) return false;
  clearInterval(pl.timer);
  P.delete(id);
  if (release && pl.run === 'stream') wled.request(pl.dev.ip, '/json/state', { method: 'POST', body: { live: false } }).catch(() => {}); // back to its own effect now
  return true;
}

// WLED speed for the Image effect: wait = delay * (2 - sx/128), so sx = 128 * (2 - 1/speed).
const imageSx = sp => Math.max(0, Math.min(255, Math.round(128 * (2 - 1 / Math.max(0.5, sp)))));

/** Play a library picture or a panel effect on a matrix. opts: { kind, mediaId, fx, mode, fit, speed, params } */
async function play(dev, opts = {}) {
  const d = await describe(dev);
  if (!d.isMatrix) throw new Error(d.native.why);
  const kind = opts.kind === 'fx' ? 'fx' : 'media';
  const mode = ['native', 'stream', 'auto'].includes(opts.mode) ? opts.mode : 'auto';
  const fit = ['fill', 'fit', 'stretch'].includes(opts.fit) ? opts.fit : 'fill';
  const speed = Math.max(0.25, Math.min(4, Number(opts.speed) || 1));
  let whyStream = null, run;
  if (kind === 'fx') { run = 'stream'; if (mode === 'native') whyStream = 'Panel effects are drawn live by the panel. Use "Save as GIF" to run one on the controller by itself.'; }
  else if (mode === 'stream') run = 'stream';
  else if (!d.native.ok) { run = 'stream'; whyStream = d.native.why; }
  else run = 'native';
  const m = kind === 'media' ? media.get(opts.mediaId) : null;
  if (kind === 'media' && !m) throw new Error('Pick a picture from your library');
  const fx = kind === 'fx' ? mfx.EFFECTS[opts.fx] : null;
  if (kind === 'fx' && !fx) throw new Error('Unknown matrix effect');

  if (run === 'native') {
    // Picture -> GIF at the segment's exact size -> controller -> "Image" effect on that segment.
    const sw = d.seg?.w || d.w, sh = d.seg?.h || d.h;
    const frames = media.fitted(m.id, sw, sh, fit);
    const gif = Buffer.from(GIF.encode(sw, sh, frames));
    const hash = crypto.createHash('sha1').update(gif).digest('hex').slice(0, 6);
    const file = `${slug(m.name)}-${hash}.gif`;
    let files = await listFiles(dev);
    const exists = files?.some(f => f.name === file);
    if (!exists) {
      if (d.fs && gif.length + 16384 > d.fs.free) {
        const msg = `Not enough room on the controller (needs ${Math.ceil(gif.length / 1024)} KB, ${Math.floor(d.fs.free / 1024)} KB free). Delete pictures under "On the controller", or stream it instead.`;
        if (mode === 'native') throw new Error(msg);
        run = 'stream'; whyStream = msg;
      } else {
        // Tidy up: older copies of this same picture the panel saved before (other fit, other size).
        for (const f of files || []) { const mm = PANEL_FILE.exec(f.name); if (mm && mm[1] === slug(m.name) && f.name !== file) await deleteFile(dev, f.name).catch(() => {}); }
        await uploadGif(dev, file, gif);
      }
    }
    if (run === 'native') {
      stopPlayer(dev.id, { release: false });
      const seg = { id: d.seg?.id ?? 0, fxName: 'Image', n: file, sx: imageSx(speed), ix: 0, on: true };
      const [r] = await applyToDevices([dev.id], { on: true, live: false, seg });
      if (!r.ok) throw new Error(r.error);
      P.set(dev.id, { dev, kind, run, mediaId: m.id, name: m.name, file, fit, speed, startedAt: Date.now(), bytes: gif.length, timer: null });
      return status(dev.id);
    }
  }

  // Streamed
  stopPlayer(dev.id, { release: false });
  const w = d.w, h = d.h;
  const pl = { dev, kind, run: 'stream', name: kind === 'fx' ? fx.name : m.name, mediaId: m?.id || null, fxId: kind === 'fx' ? opts.fx : null, fit, speed, whyStream,
    w, h, host: hostOf(dev.ip), port: dev.ddpPort || DDP_PORT, seq: 0, packets: 0, out: Buffer.alloc(w * h * 3), lastTick: Date.now(), lastSend: 0, t: 0, startedAt: Date.now(), error: null };
  if (kind === 'fx') {
    const colors = Array.isArray(opts.params?.colors) && opts.params.colors.length ? opts.params.colors.slice(0, 6) : [[255, 40, 40], [40, 200, 60], [255, 255, 255]];
    pl.params = { ...(opts.params || {}), colors, intensity: Math.max(0, Math.min(1, Number(opts.params?.intensity ?? 0.5))), speed };
    for (const [k, o] of Object.entries(fx.options || {})) if (pl.params[k] === undefined) pl.params[k] = o.def;
    if (fx.needsMedia) {
      const pic = opts.params?.mediaId && media.get(opts.params.mediaId);
      if (pic) { const ph = Math.max(4, Math.round(h * 0.6)), pw = Math.max(4, Math.round(ph * pic.w / pic.h)); const fr = media.fitted(pic.id, Math.min(w, pw), ph, 'fit'); pl.params.picture = { w: Math.min(w, pw), h: ph, frames: fr, total: fr.reduce((a, f) => a + f.ms, 0) }; pl.params.mediaId = pic.id; }
    }
    pl.fx = fx; pl.state = fx.init(w, h, pl.params); pl.canvas = new Float32Array(w * h * 3);
    pl.timer = setInterval(() => { try { streamTick(pl); } catch (e) { pl.error = e.message; } }, 1000 / FPS);
  } else {
    pl.frames = media.fitted(m.id, w, h, fit); pl.fi = 0; pl.left = pl.frames[0].ms;
    pl.timer = setInterval(() => { try { streamTick(pl); } catch (e) { pl.error = e.message; } }, 1000 / FPS);
  }
  P.set(dev.id, pl);
  streamTick(pl);
  return status(dev.id);
}

/** Play a GIF that is already on the controller (natively). */
async function playFile(dev, name, { speed = 1 } = {}) {
  const d = await describe(dev);
  if (!d.native.ok) throw new Error(d.native.why);
  stopPlayer(dev.id, { release: false });
  const [r] = await applyToDevices([dev.id], { on: true, live: false, seg: { id: d.seg?.id ?? 0, fxName: 'Image', n: name, sx: imageSx(speed), ix: 0, on: true } });
  if (!r.ok) throw new Error(r.error);
  P.set(dev.id, { dev, kind: 'file', run: 'native', name: name.replace(PANEL_FILE, '$1').replace(/\.gif$/i, ''), file: name, speed, startedAt: Date.now(), timer: null });
  return status(dev.id);
}

/** Change speed (and effect settings) while playing, without starting over. */
async function adjust(dev, { speed, params } = {}) {
  const pl = P.get(dev.id);
  if (!pl) throw new Error('Nothing is playing on this matrix');
  if (speed !== undefined) pl.speed = Math.max(0.25, Math.min(4, Number(speed) || 1));
  if (pl.run === 'native' && speed !== undefined) {
    const d = await describe(dev);
    await applyToDevices([dev.id], { seg: { id: d.seg?.id ?? 0, sx: imageSx(pl.speed) } });
  }
  if (pl.kind === 'fx' && params) {
    if (Array.isArray(params.colors) && params.colors.length) pl.params.colors = params.colors.slice(0, 6);
    if (params.intensity !== undefined) pl.params.intensity = Math.max(0, Math.min(1, Number(params.intensity)));
    for (const k of Object.keys(pl.fx.options || {})) if (params[k] !== undefined) pl.params[k] = params[k];
    pl.params.speed = pl.speed;
  }
  return status(dev.id);
}

async function stop(dev) {
  const pl = P.get(dev.id);
  const was = stopPlayer(dev.id);
  // A native picture keeps playing on the controller until told otherwise: switch that segment back to a plain color.
  if (pl?.run === 'native') {
    const st = await wled.request(dev.ip, '/json/state').catch(() => null);
    const seg = (st?.seg || []).find(s => s.n === pl.file);
    if (seg) await applyToDevices([dev.id], { seg: { id: seg.id, fxName: 'Solid', n: '' } });
  }
  return { stopped: was, native: pl?.run === 'native' };
}

/** Record a panel effect into a GIF in the library, at this matrix's size. */
function bakeToLibrary(dev, { fx, params = {}, seconds = 6, w, h }) {
  const e = mfx.EFFECTS[fx];
  if (!e) throw new Error('Unknown matrix effect');
  const W = Math.max(4, Math.min(128, Number(w) || dev?.matrix?.w || 32)), H = Math.max(4, Math.min(128, Number(h) || dev?.matrix?.h || 16));
  const colors = Array.isArray(params.colors) && params.colors.length ? params.colors : [[255, 40, 40], [40, 200, 60], [255, 255, 255]];
  const Pm = { ...params, colors, intensity: Math.max(0, Math.min(1, Number(params.intensity ?? 0.5))), speed: Math.max(0.25, Math.min(4, Number(params.speed) || 1)) };
  for (const [k, o] of Object.entries(e.options || {})) if (Pm[k] === undefined) Pm[k] = o.def;
  const frames = mfx.bake(fx, W, H, Pm, { seconds: Math.max(2, Math.min(15, Number(seconds) || 6)), fps: 15 });
  return media.add(Buffer.from(GIF.encode(W, H, frames)), { name: e.name, source: 'effect' });
}

function status(id) {
  const pl = P.get(id);
  if (!pl) return null;
  return { kind: pl.kind, run: pl.run, name: pl.name, mediaId: pl.mediaId || null, fx: pl.fxId || null, file: pl.file || null, fit: pl.fit || null, speed: pl.speed,
    startedAt: pl.startedAt, whyStream: pl.whyStream || null, error: pl.error || null, held: pl.run === 'stream' && isHeld(id),
    leds: pl.run === 'stream' ? pl.w * pl.h : null, fps: pl.run === 'stream' ? (pl.kind === 'fx' ? FPS : null) : null };
}
function all() { return [...P.values()].map(pl => ({ id: pl.dev.id, ...status(pl.dev.id) })); }
/** Controllers the panel is streaming a matrix picture/effect to (Big show leaves these alone). */
function streamingIds() { return [...P.values()].filter(p => p.run === 'stream').map(p => p.dev.id); }
function streamRate() {
  return [...P.values()].filter(p => p.run === 'stream').reduce((a, p) => {
    const bytes = p.w * p.h * 3 + Math.ceil(p.w * p.h / MAX_PER_PACKET) * 38;
    const fps = p.kind === 'fx' ? FPS : Math.min(FPS, Math.max(2, p.frames.length > 1 ? 1000 / (p.frames.reduce((s, f) => s + f.ms, 0) / p.frames.length) * p.speed : 2));
    return a + bytes * fps;
  }, 0);
}
function stopAll() { for (const id of [...P.keys()]) stopPlayer(id); }

module.exports = { setup, describe, effects2d, listFiles, deleteFile, play, playFile, adjust, stop, stopAll, bakeToLibrary, status, all, streamingIds, streamRate, imageSx, _P: P };
