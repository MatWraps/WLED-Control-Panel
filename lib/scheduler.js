// Schedules: turn controllers/groups on or off, set brightness, run a WLED preset, a Big show preset or a playlist
// at a clock time or at sunrise/sunset/dawn/dusk (with an offset), on chosen weekdays, with an optional end time.
// Times are evaluated in the panel's time zone (settings.tz, default: this computer's). Sun times need a location
// (settings.lat/lon), which can be typed in, taken from the browser, or copied from a WLED controller's Time settings.
const store = require('./store');
const wled = require('./wled');
const backoff = require('./backoff');

// Controllers another app (xLights, FPP...) is streaming to are left alone. What a schedule wanted to do to them is
// kept (latest wins) and applied as soon as the other app stops.
const waiting = new Map(); // devId -> state
async function applyGivingWay(ids, state) {
  const held = ids.filter(id => backoff.held(id)), free = ids.filter(id => !backoff.held(id));
  for (const id of held) waiting.set(id, { ...(waiting.get(id) || {}), ...state });
  for (const id of free) waiting.delete(id);
  const res = free.length ? await deps.applyToDevices(free, state) : [];
  return res.concat(held.map(id => ({ id, ok: true, waiting: true })));
}
backoff.onChange((what, id) => {
  if (what !== 'release' || !waiting.has(id) || !deps) return;
  // A moment later, so it lands after a Big show rejoining the same controller (the schedule is the newer wish).
  setTimeout(() => { const st = waiting.get(id); if (!st || backoff.held(id)) return; waiting.delete(id); deps.applyToDevices([id], st).catch(() => {}); }, 1000);
});

// ---------- sun position (after the NOAA / suncalc formulas) ----------
const rad = Math.PI / 180, dayMs = 864e5, J1970 = 2440588, J2000 = 2451545, J0 = 0.0009, E = rad * 23.4397;
const toDays = ms => ms / dayMs - 0.5 + J1970 - J2000;
const fromJulian = j => (j + 0.5 - J1970) * dayMs;
const SUN_ANGLES = { sunrise: -0.833, sunset: -0.833, dawn: -6, dusk: -6 };
function sunTimes(ms, lat, lon) {
  const lw = rad * -lon, phi = rad * lat, d = toDays(ms);
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(E) * Math.sin(L));
  const Jnoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const out = { noon: fromJulian(Jnoon) };
  for (const [name, h] of Object.entries(SUN_ANGLES)) {
    const w = Math.acos((Math.sin(h * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
    if (Number.isNaN(w)) { out[name] = null; continue; } // polar day/night
    const Jset = J2000 + (J0 + (w + lw) / (2 * Math.PI) + n) + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    out[name] = fromJulian(name === 'sunrise' || name === 'dawn' ? Jnoon - (Jset - Jnoon) : Jset);
  }
  return out;
}

// ---------- time zone helpers ----------
const defaultTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function tzOf() { const tz = store.get().settings?.tz; try { if (tz) { Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } } catch { /* bad tz */ } return defaultTz(); }
const fmtCache = new Map();
function partsIn(ms, tz) {
  if (!fmtCache.has(tz)) fmtCache.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }));
  const p = Object.fromEntries(fmtCache.get(tz).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, ymd: `${p.year}-${p.month}-${p.day}`, dow, min: +p.hour * 60 + +p.minute + +p.second / 60 };
}
// Epoch ms of local wall time (ymd, minute-of-day) in tz.
function epochOf(y, m, d, min, tz) {
  let guess = Date.UTC(y, m - 1, d) + min * 60000;
  for (let i = 0; i < 2; i++) { const p = partsIn(guess, tz); const off = (Date.UTC(p.y, p.m - 1, p.d) + p.min * 60000) - guess; guess = Date.UTC(y, m - 1, d) + min * 60000 - off; }
  return guess;
}

function location() {
  const s = store.get().settings || {};
  const lat = Number(s.lat), lon = Number(s.lon);
  return s.lat != null && s.lon != null && Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : null;
}

// Minute of day (in tz) when a trigger fires on local date y-m-d, or null.
function triggerMinute(trig, y, m, d, tz) {
  if (!trig) return null;
  const off = Number(trig.offset) || 0;
  if (trig.type === 'time') {
    const [h, mm] = String(trig.time || '').split(':').map(Number);
    if (!Number.isFinite(h)) return null;
    return h * 60 + (mm || 0);
  }
  if (!SUN_ANGLES[trig.type]) return null;
  const loc = location();
  if (!loc) return null;
  const noonish = epochOf(y, m, d, 12 * 60, tz);
  const t = sunTimes(noonish, loc.lat, loc.lon)[trig.type];
  if (t == null) return null;
  return partsIn(t, tz).min + off;
}

function sunInfo(days = 7, from = Date.now()) {
  const tz = tzOf(), loc = location();
  const out = [];
  if (!loc) return { tz, location: null, days: [] };
  for (let i = 0; i < days; i++) {
    const p = partsIn(from + i * dayMs, tz);
    const t = sunTimes(epochOf(p.y, p.m, p.d, 720, tz), loc.lat, loc.lon);
    const hm = ms => (ms == null ? null : (x => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(Math.floor(x % 60)).padStart(2, '0')}`)(partsIn(ms, tz).min));
    out.push({ date: p.ymd, dawn: hm(t.dawn), sunrise: hm(t.sunrise), sunset: hm(t.sunset), dusk: hm(t.dusk) });
  }
  return { tz, location: loc, days: out };
}

// ---------- schedules ----------
const CATCH_UP_MIN = 5; // fire up to 5 minutes late (e.g. after a restart), never older
const TRIGGERS = ['time', 'sunrise', 'sunset', 'dawn', 'dusk'];
const ACTIONS = ['scene', 'on', 'off', 'brightness', 'wledPreset', 'show', 'playlist', 'stopShow']; // wledPreset/show/playlist: older schedules (now scenes)
let deps = null; // { applyToDevices(ids, state), show, studio }
let timer = null;
const log = []; // recent firings

function cleanTrigger(t) {
  if (!t || !TRIGGERS.includes(t.type)) return null;
  return { type: t.type, time: t.type === 'time' ? String(t.time || '18:00').slice(0, 5) : undefined, offset: t.type === 'time' ? 0 : Math.max(-720, Math.min(720, Math.round(Number(t.offset) || 0))) };
}
function clean(b) {
  const a = b.action || {};
  const days = Array.isArray(b.days) ? [...new Set(b.days.map(Number).filter(x => x >= 0 && x <= 6))].sort() : [0, 1, 2, 3, 4, 5, 6];
  return {
    name: String(b.name || 'Schedule').slice(0, 60),
    enabled: b.enabled !== false,
    days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
    start: cleanTrigger(b.start) || { type: 'sunset', offset: 0 },
    end: cleanTrigger(b.end), // optional: turn off / stop at this time
    // scene: true = "the scene's own lights" (only for scene actions)
    targets: b.targets?.scene && a.type === 'scene' ? { scene: true } : b.targets?.all ? { all: true } : { devices: (b.targets?.devices || []).map(String), groups: (b.targets?.groups || []).map(String) },
    action: {
      type: ACTIONS.includes(a.type) ? a.type : 'on',
      bri: a.bri != null ? Math.max(1, Math.min(255, Math.round(Number(a.bri)))) : undefined,
      ps: a.ps != null ? Math.max(1, Math.min(250, Math.round(Number(a.ps)))) : undefined,
      presetId: a.presetId || undefined, playlistId: a.playlistId || undefined,
      sceneId: a.type === 'scene' && a.sceneId ? String(a.sceneId) : undefined,
    },
  };
}
const list = () => store.get().schedules;
function save(body, id) {
  const arr = list();
  const c = clean(body || {});
  let s = id && arr.find(x => x.id === id);
  if (s) Object.assign(s, c); else { s = { id: 'sc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...c, lastFired: {} }; arr.push(s); }
  s.editedAt = Date.now(); // the troubleshooter doesn't call a firing from before this "missed"
  // Don't fire immediately for a time that already passed today when a schedule is created or edited.
  const p = partsIn(Date.now(), tzOf());
  s.lastFired = {};
  for (const which of ['start', 'end']) { const m = triggerMinute(s[which], p.y, p.m, p.d, tzOf()); if (m != null && p.min >= m) s.lastFired[which] = p.ymd; }
  store.save();
  return withNext(s);
}
function remove(id) { store.get().schedules = list().filter(s => s.id !== id); store.save(); }

function targetIds(s) {
  const st = store.get();
  if (s.targets.scene) { const sc = require('./scenes').get(s.action.sceneId); return sc ? require('./scenes').targetIds(sc.targets) : []; }
  if (s.targets.all) return store.lights().map(d => d.id);
  const ids = new Set(s.targets.devices || []);
  for (const gid of s.targets.groups || []) for (const m of st.groups.find(g => g.id === gid)?.members || []) ids.add(m);
  return [...ids].filter(id => st.devices.some(d => d.id === id) && !store.isSound(id)); // sound sources have no lights
}

async function runAction(s, which) {
  const ids = targetIds(s), a = s.action;
  const show = deps.show;
  let result;
  if (a.type === 'scene') {
    const scenes = require('./scenes');
    if (!scenes.get(a.sceneId)) throw new Error('scene not found');
    const only = s.targets.scene ? null : s.targets.all ? 'all' : ids;
    const r = which === 'end' ? await scenes.deactivate(a.sceneId, { only }) : await scenes.activate(a.sceneId, { only });
    return { devices: r.devices, failed: r.failed || 0, ...(r.waiting ? { waiting: r.waiting } : {}) };
  }
  if (which === 'end') {
    if (['show', 'playlist', 'stopShow'].includes(a.type)) show.stop();
    result = await applyGivingWay(ids, { on: false });
  } else if (a.type === 'on') result = await applyGivingWay(ids, { on: true, ...(a.bri ? { bri: a.bri } : {}) });
  else if (a.type === 'off') result = await applyGivingWay(ids, { on: false });
  else if (a.type === 'brightness') result = await applyGivingWay(ids, { on: true, bri: a.bri || 128 });
  else if (a.type === 'wledPreset') result = await applyGivingWay(ids, { ps: a.ps || 1 });
  else if (a.type === 'stopShow') { show.stop(); result = []; }
  else if (a.type === 'show') {
    const pr = deps.studio.get('presets', a.presetId);
    if (!pr) throw new Error('preset not found');
    await applyGivingWay(ids, { on: true });
    await show.start({ ...pr.opts, deviceIds: s.targets.all ? null : ids });
    result = [];
  } else if (a.type === 'playlist') {
    const pl = deps.studio.get('playlists', a.playlistId);
    if (!pl) throw new Error('playlist not found');
    await applyGivingWay(ids, { on: true });
    await show.playPlaylist(pl);
    result = [];
  }
  const failed = (result || []).filter(r => !r.ok).length;
  const held = (result || []).filter(r => r.waiting).length;
  return { devices: ids.length, failed, ...(held ? { waiting: held } : {}) };
}

async function fire(s, which, manual = false) {
  const entry = { at: Date.now(), id: s.id, name: s.name, which, manual };
  try { Object.assign(entry, await runAction(s, which), { ok: true }); }
  catch (e) { Object.assign(entry, { ok: false, error: e.message }); }
  log.unshift(entry); log.length = Math.min(log.length, 50);
  s.lastResult = entry;
  store.save();
  return entry;
}

async function check(now = Date.now()) {
  const tz = tzOf(), p = partsIn(now, tz);
  for (const s of list()) {
    if (!s.enabled || !s.days.includes(p.dow)) continue;
    s.lastFired ||= {};
    for (const which of ['start', 'end']) {
      const m = triggerMinute(s[which], p.y, p.m, p.d, tz);
      if (m == null || s.lastFired[which] === p.ymd) continue;
      if (p.min >= m && p.min < m + CATCH_UP_MIN) { s.lastFired[which] = p.ymd; store.save(); await fire(s, which); }
    }
  }
}

// Next firing time (epoch ms) of a schedule's start and end, looking 8 days ahead.
function nextOf(s, which, now = Date.now()) {
  if (!s.enabled || !s[which]) return null;
  const tz = tzOf();
  for (let i = 0; i < 9; i++) {
    const p = partsIn(now + i * dayMs, tz);
    if (!s.days.includes(p.dow)) continue;
    const m = triggerMinute(s[which], p.y, p.m, p.d, tz);
    if (m == null) continue;
    const at = epochOf(p.y, p.m, p.d, m, tz);
    if (at > now && !(i === 0 && s.lastFired?.[which] === p.ymd)) return at;
  }
  return null;
}
const withNext = s => ({ ...s, next: { start: nextOf(s, 'start'), end: nextOf(s, 'end') } });

function status() {
  const tz = tzOf();
  return { tz, now: Date.now(), local: partsIn(Date.now(), tz), location: location(), settings: (({ auth, homeAssistant, ...rest }) => rest)(store.get().settings || {}), schedules: list().map(withNext), log: log.slice(0, 20), running: !!timer };
}

function start(d) {
  deps = d;
  clearInterval(timer);
  timer = setInterval(() => check().catch(() => {}), 15000);
  check().catch(() => {});
}
function stopTimer() { clearInterval(timer); timer = null; }

async function run(id, which = 'start') {
  const s = list().find(x => x.id === id);
  if (!s) throw new Error('schedule not found');
  return fire(s, which === 'end' ? 'end' : 'start', true);
}

// Settings: { tz, lat, lon, place }
function setSettings(b) {
  const st = store.get();
  const s = st.settings;
  if (b.tz !== undefined) {
    if (b.tz) { try { Intl.DateTimeFormat('en-US', { timeZone: b.tz }); } catch { throw new Error('Unknown time zone ' + b.tz); } }
    s.tz = b.tz || null;
  }
  for (const k of ['lat', 'lon']) if (b[k] !== undefined) {
    const v = b[k] === '' || b[k] == null ? null : Number(b[k]);
    if (v != null && (!Number.isFinite(v) || Math.abs(v) > (k === 'lat' ? 90 : 180))) throw new Error('Bad ' + (k === 'lat' ? 'latitude' : 'longitude'));
    s[k] = v;
  }
  if (b.place !== undefined) s.place = String(b.place || '').slice(0, 80);
  store.save();
  // Re-arm today's triggers against the new clock/location so nothing fires by surprise.
  for (const sc of list()) save(sc, sc.id);
  return status();
}

// WLED keeps a location for its own sunrise/sunset presets (Config > Time & Macros): cfg.if.ntp.lt / ln.
async function locationFromDevices() {
  for (const d of store.get().devices) {
    try {
      const cfg = await wled.request(d.ip, '/json/cfg');
      const ntp = cfg?.if?.ntp || {};
      const lat = Number(ntp.lt), lon = Number(ntp.ln);
      if (Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon)) return { lat, lon, from: d.name };
    } catch { /* offline */ }
  }
  return null;
}

module.exports = { applyGivingWay, ready: () => !!deps, tzOf, targetIds, triggerMinute, location, CATCH_UP_MIN, start, stop: stopTimer, check, status, list, save, remove, run, setSettings, sunTimes, sunInfo, locationFromDevices, partsIn, epochOf, nextOf, TRIGGERS, ACTIONS, _log: log };
