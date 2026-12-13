// Controller health: memory, frame rate vs target, power limiter, WiFi, uptime/restarts, file system.
// Polls /json/si (state + info in one request) in the background (every 15 s, every 3 s while the Performance
// screen is open) and keeps one hour of history per controller so dips and restarts show up.
// Frame rate is only judged while the light is actually animating: WLED draws no frames while it is off
// (or at brightness 0), and only redraws a few times a second for a still effect like Solid, so a low number
// there is normal and not a problem.
const store = require('./store');
const wled = require('./wled');
const backoff = require('./backoff');

const HISTORY = 400;
// Effects that WLED doesn't animate: it redraws them only every ~350 ms, so their frame rate reads ~3 FPS.
const STILL_FX = new Set([0]); // 0 = Solid

/** 'off', 'still' or 'animating', from a WLED state object (null when unknown, e.g. while giving way). */
function drawMode(state) {
  if (!state || typeof state !== 'object') return null;
  if (state.on === false || state.bri === 0) return 'off';
  const segs = (Array.isArray(state.seg) ? state.seg : []).filter(g => g && g.on !== false && g.bri !== 0 && (g.len ?? 1) > 0 && g.stop !== 0);
  if (!segs.length) return 'off';
  return segs.every(g => g.frz || STILL_FX.has(Number(g.fx ?? 0))) ? 'still' : 'animating';
}

// One request for state + info. WLED older than 0.10 has no /json/si: fall back to /json/info + /json/state.
async function readSi(d, r, opts) {
  if (!r.noSi) {
    try {
      const si = await wled.request(d.ip, '/json/si', opts);
      if (si && si.info && typeof si.info === 'object') return si;
      r.noSi = true;
    } catch (e) {
      if (!/HTTP (404|400|501)/.test(e.message || '')) throw e; // offline/timeout: don't give up on /json/si
      r.noSi = true;
    }
  }
  const info = await wled.request(d.ip, '/json/info', opts);
  const state = await wled.request(d.ip, '/json/state', opts).catch(() => null);
  return { info, state };
}
const P = new Map(); // devId -> { samples:[], reboots:[], targetFps, cfgAt, lastUptime, offlineSince }
let timer = null, lastView = 0, busy = false;

function rec(id) {
  if (!P.has(id)) P.set(id, { samples: [], reboots: [], targetFps: null, cfgAt: 0, lastUptime: null, offlineSince: null });
  return P.get(id);
}

async function pollOne(d, { fast = false } = {}) {
  const r = rec(d.id);
  const held = backoff.held(d.id);
  // While another app streams to it, ask as little as possible: no fast polling, no settings read.
  if (held && fast) { const last = r.samples[r.samples.length - 1]; if (last && Date.now() - last.t < 14e3) return; }
  try {
    // While giving way keep to the tiny /json/info (no state, so no on/off: frame rate isn't judged while streamed anyway).
    const opts = { timeout: 2500, retries: held ? 0 : 3 };
    const { info, state } = held ? { info: await wled.request(d.ip, '/json/info', opts), state: null } : await readSi(d, r, opts);
    backoff.observe(d, info);
    if (!held && !backoff.held(d.id) && (!r.targetFps || Date.now() - r.cfgAt > 10 * 60e3)) {
      try { const cfg = await wled.request(d.ip, '/json/cfg', { timeout: 3000 }); r.targetFps = Number(cfg?.hw?.led?.fps) || 42; } catch { r.targetFps ||= 42; }
      r.cfgAt = Date.now();
    }
    const s = {
      t: Date.now(), heap: info.freeheap ?? null, maxalloc: info.maxalloc ?? null, psram: info.psram ?? null,
      fps: info.leds?.fps ?? null, pwr: info.leds?.pwr ?? 0, maxpwr: info.leds?.maxpwr ?? 0, leds: info.leds?.count ?? 0,
      signal: info.wifi?.signal ?? null, rssi: info.wifi?.rssi ?? null, channel: info.wifi?.channel ?? null,
      uptime: info.uptime ?? null, fsu: info.fs?.u ?? null, fst: info.fs?.t ?? null, live: !!info.live, lm: info.lm || '', lip: info.lip || '',
      on: state ? state.on !== false : null, bri: state?.bri ?? null, draw: drawMode(state),
    };
    if (r.lastUptime != null && s.uptime != null && s.uptime + 30 < r.lastUptime) r.reboots.unshift({ at: Date.now() - s.uptime * 1000, uptimeBefore: r.lastUptime });
    r.reboots.length = Math.min(r.reboots.length, 20);
    r.lastUptime = s.uptime;
    r.info = { arch: info.arch, ver: info.ver, core: info.core, opt: info.opt, rgbw: info.leds?.rgbw };
    r.samples.push(s); if (r.samples.length > HISTORY) r.samples.shift();
    r.offlineSince = null;
  } catch {
    r.offlineSince ||= Date.now();
    r.samples.push({ t: Date.now(), offline: true }); if (r.samples.length > HISTORY) r.samples.shift();
  }
}

async function poll() {
  if (busy) return;
  busy = true;
  const fast = curInterval > 0 && curInterval < 15000;
  try { await Promise.all(store.get().devices.map(d => pollOne(d, { fast }))); } finally { busy = false; }
}
// Second look a few seconds after a controller first shows another app's stream (see backoff.js).
backoff.setRecheck(id => { const d = store.getDevice(id); if (d) pollOne(d).catch(() => {}); });

// Thresholds. ESP8266 has ~80 KB of heap in total, ESP32 ~320 KB (plus PSRAM on some boards).
function assess(d, r) {
  const W = [];
  const add = (level, text, tip) => W.push({ level, text, tip });
  const last = r.samples[r.samples.length - 1];
  if (!last) return { level: 'unknown', warnings: [] };
  if (last.offline) { add('crit', 'Not answering', 'Check its power and WiFi. It has been offline since ' + new Date(r.offlineSince).toLocaleTimeString() + '.'); return { level: 'crit', warnings: W }; }
  const small = /8266/.test(r.info?.arch || '');
  const kb = x => Math.round(x / 1024);
  if (last.heap != null) {
    const crit = small ? 6000 : 10000, warn = small ? 12000 : 24000;
    if (last.heap < crit) add('crit', `Very low memory: ${kb(last.heap)} KB free`, 'WLED gets unstable below ~10 KB. Use fewer segments, fewer LEDs per controller, turn off usermods you don\'t use, or move to an ESP32.');
    else if (last.heap < warn) add('warn', `Memory getting low: ${kb(last.heap)} KB free`, 'Heavy 2D or audio effects and many segments use memory. Keep an eye on it.');
  }
  if (last.maxalloc != null && last.maxalloc < (small ? 4000 : 8000)) add('warn', `Memory is fragmented (largest free block ${kb(last.maxalloc)} KB)`, 'A restart clears it. If it keeps coming back, reduce segments or effects.');
  const target = r.targetFps || 42;
  // Only samples where it was really animating count: off, still (Solid) and streamed samples say nothing about speed.
  const fpsMode = last.live ? 'live' : last.draw || 'animating';
  const recent = r.samples.slice(-6).filter(s => !s.offline && s.fps != null && !s.live && (s.draw == null || s.draw === 'animating'));
  const avgFps = fpsMode === 'animating' && recent.length ? recent.reduce((a, s) => a + s.fps, 0) / recent.length : null;
  const sound = d?.role === 'sound'; // a sound source has no lights: frame rate and power say nothing
  if (avgFps != null && !sound) {
    if (avgFps < target * 0.45) add('crit', `Frame rate ${Math.round(avgFps)} of ${target} FPS`, `It can't keep up: animations will look choppy. ${last.leds} LEDs on one controller is a lot for its effects; split outputs across more pins, lower the LED count, or pick lighter effects.`);
    else if (avgFps < target * 0.7) add('warn', `Frame rate ${Math.round(avgFps)} of ${target} FPS`, 'Working hard. Heavy effects or many LEDs per output slow it down.');
  }
  if (!sound && last.maxpwr > 0 && last.pwr >= last.maxpwr * 0.92) add('warn', `At its power limit (${(last.pwr / 1000).toFixed(1)} of ${(last.maxpwr / 1000).toFixed(1)} A)`, 'WLED is dimming the lights to stay under the limit set in LED Preferences. Use a bigger supply or lower brightness.');
  if (last.signal != null) {
    if (last.signal < 30) add('crit', `Weak WiFi (${last.signal}%, ${last.rssi} dBm)`, 'Expect dropped sync and slow responses. Move the access point closer or use an external antenna.');
    else if (last.signal < 50) add('warn', `So-so WiFi (${last.signal}%, ${last.rssi} dBm)`, 'Big shows and audio sync need a steady signal.');
  }
  const lastReboot = r.reboots[0];
  if (lastReboot && Date.now() - lastReboot.at < 3600e3) add('warn', `Restarted at ${new Date(lastReboot.at).toLocaleTimeString()}`, 'An unexpected restart can be a crash (often low memory) or a power dip.');
  else if (last.uptime != null && last.uptime < 600 && r.samples.length < 3) add('info', `Started ${Math.round(last.uptime / 60)} min ago`, '');
  if (last.fsu != null && last.fst && last.fsu / last.fst > 0.85) add('warn', `Storage ${Math.round((last.fsu / last.fst) * 100)}% full`, 'Delete unused presets or custom palettes.');
  const level = W.some(w => w.level === 'crit') ? 'crit' : W.some(w => w.level === 'warn') ? 'warn' : 'ok';
  return { level, warnings: W, avgFps: sound ? null : avgFps, fpsMode };
}

function status({ background = false } = {}) {
  if (!background) lastView = Date.now();
  restartTimer();
  const devices = store.get().devices.map(d => {
    const r = rec(d.id), last = r.samples[r.samples.length - 1] || null;
    const a = assess(d, r);
    const hist = k => r.samples.map(s => (s.offline || (k === 'fps' && s.draw === 'off') ? null : s[k]));
    return {
      id: d.id, name: d.name, ip: d.ip, sound: d.role === 'sound', info: r.info || null, targetFps: r.targetFps, last, level: a.level, warnings: a.warnings, avgFps: a.avgFps, fpsMode: a.fpsMode,
      reboots: r.reboots, history: { t: r.samples.map(s => s.t), heap: hist('heap'), fps: hist('fps'), signal: hist('signal'), pwr: hist('pwr') },
    };
  });
  const order = { crit: 0, warn: 1, unknown: 2, ok: 3 };
  devices.sort((a, b) => order[a.level] - order[b.level] || a.name.localeCompare(b.name));
  return { at: Date.now(), devices, summary: { crit: devices.filter(d => d.level === 'crit').length, warn: devices.filter(d => d.level === 'warn').length, ok: devices.filter(d => d.level === 'ok').length } };
}

let curInterval = 0;
function restartTimer() {
  const want = Date.now() - lastView < 30e3 ? 3000 : 15000;
  if (timer && want === curInterval) return;
  clearInterval(timer);
  curInterval = want;
  timer = setInterval(() => { poll().catch(() => {}); restartTimer(); }, want);
}
function start() { poll().catch(() => {}); restartTimer(); }
function stop() { clearInterval(timer); timer = null; curInterval = 0; }

/** Latest "is this controller in realtime (streamed) mode?" flag per controller, from the background poll. */
function liveFlags() {
  const out = {};
  for (const [id, r] of P) { const s = r.samples[r.samples.length - 1]; if (s && !s.offline && Date.now() - s.t < 60e3) out[id] = !!s.live; }
  return out;
}

/** Latest on/brightness seen for a controller by the background poll: { t, on, bri } or null. */
function latest(id) {
  const r = P.get(id), s = r && r.samples[r.samples.length - 1];
  return s && !s.offline && s.on != null ? { t: s.t, on: s.on, bri: s.bri } : null;
}

/** Raw record of one controller for the troubleshooter: { samples, reboots, targetFps, info, offlineSince } or null. */
function record(id) { return P.get(id) || null; }

module.exports = { start, stop, poll, status, assess, liveFlags, drawMode, latest, record, _P: P };
