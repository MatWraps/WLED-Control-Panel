// Scenes: one idea for "a saved look you can turn on". A scene says which lights, and what they show:
//   look      colors + a WLED effect (what a Theme look sends). Every controller runs it itself.
//   show      a Big show (one picture across the house). Runs natively when it can, streamed when it must
//             (mode 'auto'), so nobody has to pick native vs streamed.
//   snapshot  "what's on now": each controller's own state (effect, colors, segments), put back exactly.
//   wledPreset a preset number saved on the controllers themselves.
//   off       turn the lights off.
//   playlist  other scenes one after another for set times, looped or shuffled.
// Schedules, the Home page, Themes, Big show and Create all save and start scenes. Big show presets, Create
// playlists and "WLED preset" schedules from before scenes existed are turned into scenes once (see migrate()).
// Stored in config.json under `scenes: [...]`.
const store = require('./store');

const KINDS = ['look', 'show', 'snapshot', 'wledPreset', 'off', 'playlist'];
const newId = () => 'sn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
let deps = null; // { applyToDevices, show }
const R = { active: null, playlist: null }; // what was started last; the running scene playlist

function init(d) { deps = d; migrate(); }
const list = () => { migrate(); return store.get().scenes; };
const get = id => list().find(s => s.id === id);

// ---------- cleaning ----------
const rgb = c => (Array.isArray(c) ? c.slice(0, 4).map(x => Math.max(0, Math.min(255, Math.round(Number(x) || 0)))) : [0, 0, 0]);
const byte = (x, d) => (x == null || x === '' || !Number.isFinite(Number(x)) ? d : Math.max(0, Math.min(255, Math.round(Number(x)))));
function cleanTargets(t) {
  if (!t || t.all || (!(t.devices || []).length && !(t.groups || []).length)) return { all: true };
  return { devices: (t.devices || []).map(String), groups: (t.groups || []).map(String) };
}
function cleanSeg(s) {
  const o = {};
  if (s.fxName !== undefined) o.fxName = [].concat(s.fxName).map(String).slice(0, 4);
  if (s.fx !== undefined) o.fx = byte(s.fx, 0);
  if (s.palName !== undefined) o.palName = String(s.palName).slice(0, 40);
  if (s.pal !== undefined) o.pal = byte(s.pal, 0);
  if (Array.isArray(s.col)) o.col = s.col.slice(0, 3).map(rgb);
  for (const k of ['sx', 'ix', 'c1', 'c2', 'c3']) if (s[k] !== undefined) o[k] = byte(s[k], 128);
  return o;
}
// A controller's own state, minus what can't (or shouldn't) be sent back.
function cleanState(st) {
  if (!st || typeof st !== 'object') return null;
  const out = {};
  if (st.on !== undefined) out.on = !!st.on;
  if (st.bri !== undefined) out.bri = byte(st.bri, 128);
  if (st.mainseg !== undefined) out.mainseg = byte(st.mainseg, 0);
  if (Array.isArray(st.seg)) out.seg = st.seg.slice(0, 32).map(s => { const { lc, cln, ...rest } = s || {}; return rest; });
  return out;
}
function cleanSteps(steps) {
  return (Array.isArray(steps) ? steps : []).filter(x => x && x.sceneId).slice(0, 100)
    .map(x => ({ sceneId: String(x.sceneId), dur: Math.max(2, Math.min(86400, Math.round(Number(x.dur) || 60))) }));
}
function cleanLook(l) {
  l = l && typeof l === 'object' ? l : {};
  const kind = KINDS.includes(l.kind) ? l.kind : 'look';
  if (kind === 'look') return { kind, seg: cleanSeg(l.seg || {}), themeId: l.themeId ? String(l.themeId).slice(0, 60) : undefined, lookId: l.lookId ? String(l.lookId).slice(0, 30) : undefined };
  if (kind === 'show') {
    const o = l.opts && typeof l.opts === 'object' ? { ...l.opts } : {};
    delete o.custom; delete o.deviceIds; // drafts are never saved; which lights is the scene's job
    return { kind, opts: o };
  }
  if (kind === 'snapshot') {
    const states = {};
    for (const [id, st] of Object.entries(l.states || {})) { const c = cleanState(st); if (c) states[String(id)] = c; }
    return { kind, states };
  }
  if (kind === 'wledPreset') return { kind, ps: Math.max(1, Math.min(250, Math.round(Number(l.ps) || 1))) };
  if (kind === 'playlist') return { kind, steps: cleanSteps(l.steps), loop: l.loop !== false, shuffle: !!l.shuffle };
  return { kind };
}
function clean(b) {
  b = b || {};
  const look = cleanLook(b.look);
  return {
    name: String(b.name || 'My scene').slice(0, 60),
    icon: String(b.icon || '').slice(0, 8),
    colors: Array.isArray(b.colors) ? b.colors.slice(0, 6).map(c => String(c).slice(0, 9)) : undefined, // hex for the card
    targets: look.kind === 'snapshot' ? { devices: Object.keys(look.states), groups: [] } : cleanTargets(b.targets),
    bri: b.bri == null || b.bri === '' ? undefined : Math.max(1, byte(b.bri, 255)),
    favorite: b.favorite !== false,
    look,
  };
}

function save(body, id) {
  const arr = list();
  const c = clean(body);
  if (c.look.kind === 'playlist' && id) c.look.steps = c.look.steps.filter(s => s.sceneId !== id); // can't contain itself
  let s = id && arr.find(x => x.id === id);
  if (s) { for (const k of Object.keys(s)) if (!['id', 'createdAt', 'from'].includes(k)) delete s[k]; Object.assign(s, c, { updatedAt: Date.now() }); }
  else { s = { id: newId(), ...c, createdAt: Date.now() }; arr.push(s); }
  store.save();
  return withRun(s);
}
function remove(id) {
  const st = store.get();
  st.scenes = st.scenes.filter(s => s.id !== id);
  for (const s of st.scenes) if (s.look.kind === 'playlist') s.look.steps = s.look.steps.filter(x => x.sceneId !== id);
  if (R.active?.id === id) R.active = null;
  store.save();
}
function reorder(ids) {
  const st = store.get(), pos = new Map(ids.map((id, i) => [id, i]));
  st.scenes.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  store.save();
  return all();
}

// ---------- which lights ----------
function targetIds(t) {
  const st = store.get();
  if (!t || t.all) return st.devices.map(d => d.id);
  const ids = new Set(t.devices || []);
  for (const gid of t.groups || []) for (const m of st.groups.find(g => g.id === gid)?.members || []) ids.add(m);
  return [...ids].filter(id => st.devices.some(d => d.id === id));
}

// ---------- native or streamed ----------
// What a scene will run as, worked out the same way the Big show does it, so the UI can say so up front.
function runsAs(s, seen = new Set()) {
  const k = s.look.kind;
  if (k !== 'show' && k !== 'playlist') return { run: 'native' };
  if (k === 'show') {
    const o = s.look.opts || {};
    const mode = ['native', 'stream', 'auto'].includes(o.mode) ? o.mode : 'stream';
    const sup = deps?.show ? deps.show.nativeSupport({ source: o.source || 'builtin', effect: o.effect }) : { ok: false };
    if (mode !== 'stream' && sup.ok) return { run: 'native' };
    return { run: 'stream', why: mode === 'stream' ? 'Set to stream' : sup.why };
  }
  seen.add(s.id);
  const runs = s.look.steps.map(x => get(x.sceneId)).filter(x => x && !seen.has(x.id)).map(x => runsAs(x, seen).run);
  return { run: !runs.length ? 'native' : runs.every(r => r === 'native') ? 'native' : runs.every(r => r === 'stream') ? 'stream' : 'mixed' };
}
const withRun = s => ({ ...s, runs: runsAs(s) });
const all = () => ({ scenes: list().map(withRun), active: activeInfo(), playlist: playlistInfo() });

// ---------- turning a scene on ----------
// Controllers another app (xLights, FPP...) is streaming to get the scene when that app stops (see scheduler.js).
const giveWay = (ids, state) => { const sch = require('./scheduler'); return sch.ready() ? sch.applyGivingWay(ids, state) : deps.applyToDevices(ids, state); };
const anyFailed = res => (res || []).filter(r => !r.ok).length;

// opts.only: limit to these controllers (a schedule that picks its own lights).
async function activate(idOrScene, opts = {}) {
  if (!deps) throw new Error('Scenes are not ready yet');
  const s = typeof idOrScene === 'string' ? get(idOrScene) : idOrScene;
  if (!s) throw new Error('Scene not found');
  if (!opts.fromPlaylist) stopPlaylist();
  const everything = opts.only === 'all';
  if (everything) opts = { ...opts, only: store.get().devices.map(d => d.id) };
  const ids = opts.only && opts.only.length ? opts.only : targetIds(s.targets);
  const L = s.look, show = deps.show;
  const bri = s.bri ? { bri: s.bri } : {};
  let res = [], extra = {};
  // A scene that isn't a Big show takes the lights back from one (a streamed show would keep painting over it).
  if (L.kind !== 'show' && L.kind !== 'playlist' && show.status().running) {
    const sh = show.status();
    const showIds = sh.run === 'native' ? sh.native.map(n => n.id) : sh.targets.map(t => t.id);
    if (L.kind === 'off' || showIds.some(id => ids.includes(id))) show.stop();
  }
  if (L.kind === 'look') res = await giveWay(ids, { on: true, ...bri, live: false, seg: L.seg });
  else if (L.kind === 'off') res = await giveWay(ids, { on: false });
  else if (L.kind === 'wledPreset') res = await giveWay(ids, { ps: L.ps });
  else if (L.kind === 'snapshot') {
    const pick = Object.keys(L.states).filter(id => !opts.only || opts.only.includes(id));
    const out = await Promise.all(pick.map(id => (store.getDevice(id) ? giveWay([id], { ...L.states[id], ...bri, live: false }) : [{ id, ok: false, error: 'controller is no longer in the panel' }])));
    res = out.flat();
  } else if (L.kind === 'show') {
    const o = { ...L.opts, deviceIds: (s.targets.all && !opts.only) || everything ? null : ids };
    if (bri.bri) o.brightness = bri.bri / 255;
    await giveWay(ids, { on: true });
    const st = await show.start(o);
    extra = { run: st.run, whyStream: st.whyStream };
  } else if (L.kind === 'playlist') {
    await startPlaylist(s, opts);
  }
  if (!opts.fromPlaylist) R.active = { id: s.id, name: s.name, at: Date.now() }; // a playlist stays the active scene
  const failed = anyFailed(res), waiting = (res || []).filter(r => r.waiting).length;
  return { ok: true, id: s.id, name: s.name, devices: ids.length, failed, ...(waiting ? { waiting } : {}), ...extra, runs: runsAs(s).run };
}

// Turn a scene's lights off again (a schedule's end time).
async function deactivate(idOrScene, opts = {}) {
  const s = typeof idOrScene === 'string' ? get(idOrScene) : idOrScene;
  if (!s) throw new Error('Scene not found');
  if (R.playlist && (R.playlist.id === s.id || !opts.only)) stopPlaylist();
  const ids = opts.only === 'all' ? store.get().devices.map(d => d.id) : opts.only && opts.only.length ? opts.only : targetIds(s.targets);
  if (['show', 'playlist'].includes(s.look.kind)) deps.show.stop();
  const res = await giveWay(ids, { on: false });
  if (R.active?.id === s.id) R.active = null;
  return { ok: true, devices: ids.length, failed: anyFailed(res) };
}

// ---------- scene playlists ----------
function shuffled(a) { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
function stopPlaylist() { if (R.playlist) { clearTimeout(R.playlist.timer); R.playlist = null; } }
async function startPlaylist(s, opts) {
  const steps = s.look.steps.filter(x => { const t = get(x.sceneId); return t && t.look.kind !== 'playlist'; });
  if (!steps.length) throw new Error('This playlist has no scenes in it yet');
  stopPlaylist();
  const order = steps.map((_, i) => i);
  R.playlist = { id: s.id, name: s.name, steps, loop: s.look.loop, shuffle: s.look.shuffle, order: s.look.shuffle ? shuffled(order) : order, pos: 0, timer: null, until: 0, current: null, only: opts.only || null };
  await nextStep(R.playlist);
}
async function nextStep(P) {
  if (R.playlist !== P) return;
  if (P.pos >= P.order.length) {
    if (!P.loop) { stopPlaylist(); return; }
    P.pos = 0;
    if (P.shuffle) P.order = shuffled(P.order);
  }
  const step = P.steps[P.order[P.pos++]];
  const sc = get(step.sceneId);
  P.current = { sceneId: step.sceneId, name: sc?.name || '(deleted scene)', dur: step.dur };
  P.until = Date.now() + step.dur * 1000;
  if (sc) { try { await activate(sc, { fromPlaylist: P.id, only: P.only }); P.error = null; } catch (e) { P.error = e.message; } }
  if (R.playlist === P) P.timer = setTimeout(() => nextStep(P), step.dur * 1000);
}
async function skip() { const P = R.playlist; if (!P) throw new Error('No scene playlist is playing'); clearTimeout(P.timer); await nextStep(P); return all(); }
const playlistInfo = () => (R.playlist ? { id: R.playlist.id, name: R.playlist.name, current: R.playlist.current, remaining: Math.max(0, Math.round((R.playlist.until - Date.now()) / 1000)), error: R.playlist.error || null } : null);
function activeInfo() {
  if (!R.active) return null;
  const s = store.get().scenes.find(x => x.id === R.active.id);
  if (!s) return null;
  // A Big show scene is only "on" while that show runs.
  if (s.look.kind === 'show' && !deps?.show.status().running) return null;
  if (s.look.kind === 'playlist' && R.playlist?.id !== s.id) return null;
  return { ...R.active, ...(R.playlist ? { playlist: R.playlist.id } : {}) };
}
// Something else took over the lights (Big show started by hand, a Create playlist...): stop the scene playlist.
function interrupted() { stopPlaylist(); R.active = null; }

// ---------- "save what's on now" ----------
// If a Big show is running, that is what's on, so the scene is that show. Otherwise each controller's own state.
async function capture({ targets, name } = {}) {
  const t = cleanTargets(targets);
  const ids = targetIds(t);
  const sh = deps.show.status();
  if (sh.running && sh.opts) {
    const { custom, deviceIds, ...opts } = sh.opts;
    const showIds = sh.run === 'native' ? sh.native.map(n => n.id) : sh.targets.map(x => x.id);
    if (!targets || t.all || ids.some(id => showIds.includes(id))) {
      if (custom) throw new Error('Save your Create effect first, then save the scene');
      return { name: name || 'Big show', targets: t, look: { kind: 'show', opts }, colors: (opts.palette || []).map(hexOf) };
    }
  }
  const wled = require('./wled');
  const states = {};
  await Promise.all(ids.map(async id => {
    const d = store.getDevice(id);
    try { states[id] = cleanState(await wled.request(d.ip, '/json/state')); } catch { /* offline: left out */ }
  }));
  if (!Object.keys(states).length) throw new Error('None of those controllers answered');
  const first = Object.values(states)[0];
  const colors = (first.seg?.[0]?.col || []).filter(c => c && c.some(x => x > 0)).map(hexOf);
  return { name: name || 'Saved look', look: { kind: 'snapshot', states }, colors };
}
const hexOf = c => '#' + rgb(c).slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join('');

// ---------- moving old data over (runs once per item, safe to run again) ----------
// Big show presets -> show scenes, Create playlists -> playlist scenes, schedules that ran a preset, playlist or
// WLED preset -> schedules that turn on a scene. The old items stay where they were (Create can still export them),
// they just aren't shown as their own thing any more.
function migrate() {
  const st = store.get();
  st.scenes ||= [];
  const done = (st.settings.scenesFrom ||= []);
  const seen = new Set(done);
  const mark = id => { done.push(id); seen.add(id); };
  let changed = false;
  const byFrom = id => st.scenes.find(s => s.from === id);
  for (const p of st.studio?.presets || []) {
    if (seen.has(p.id)) continue;
    const o = { ...(p.opts || {}) }; delete o.custom; delete o.deviceIds;
    st.scenes.push({ id: newId(), name: p.name, icon: o.source === 'custom' ? '🖌' : '▶', colors: (o.palette || []).map(hexOf), targets: { all: true }, favorite: true, look: { kind: 'show', opts: o }, from: p.id, createdAt: p.createdAt || Date.now() });
    mark(p.id); changed = true;
  }
  for (const pl of st.studio?.playlists || []) {
    if (seen.has(pl.id)) continue;
    const steps = pl.entries.map(e => ({ sceneId: byFrom(e.presetId)?.id, dur: e.dur })).filter(x => x.sceneId);
    st.scenes.push({ id: newId(), name: pl.name, icon: '🔁', targets: { all: true }, favorite: true, look: { kind: 'playlist', steps, loop: pl.loop !== false, shuffle: !!pl.shuffle }, from: pl.id, createdAt: pl.createdAt || Date.now() });
    mark(pl.id); changed = true;
  }
  for (const sc of st.schedules || []) {
    const a = sc.action || {};
    let sceneId = null;
    if (a.type === 'show') sceneId = byFrom(a.presetId)?.id;
    else if (a.type === 'playlist') sceneId = byFrom(a.playlistId)?.id;
    else if (a.type === 'wledPreset') {
      const key = 'ps' + (a.ps || 1);
      let s = st.scenes.find(x => x.from === key);
      if (!s) { s = { id: newId(), name: `WLED preset ${a.ps || 1}`, icon: '💾', targets: { all: true }, favorite: false, look: { kind: 'wledPreset', ps: a.ps || 1 }, from: key, createdAt: Date.now() }; st.scenes.push(s); }
      sceneId = s.id;
    } else continue;
    if (!sceneId) continue; // its preset is gone: leave the schedule as it was
    // The schedule keeps its own "which lights", so it does exactly what it did before.
    sc.action = { type: 'scene', sceneId, ...(a.bri ? { bri: a.bri } : {}) };
    changed = true;
  }
  if (st.settings.setupDone === undefined) { st.settings.setupDone = st.devices.length > 0; changed = true; } // people who already set up skip the first-run guide
  if (changed) store.save();
}

// Bundles (Create > Library export/import) can carry scenes too. Snapshots and WLED presets belong to one house's
// controllers, so only looks, shows and playlists travel.
function exportable(ids) {
  const pick = ids ? list().filter(s => ids.includes(s.id)) : list();
  const want = new Map(pick.map(s => [s.id, s]));
  for (const s of pick) if (s.look.kind === 'playlist') for (const x of s.look.steps) { const t = get(x.sceneId); if (t) want.set(t.id, t); }
  return [...want.values()].filter(s => ['look', 'show', 'playlist', 'off'].includes(s.look.kind)).map(({ createdAt, updatedAt, from, targets, ...s }) => s);
}
function importScenes(arr, fxMap = {}) {
  const map = {}, out = [];
  const items = (Array.isArray(arr) ? arr : []).filter(s => s && s.look);
  for (const s of items.filter(x => x.look.kind !== 'playlist').concat(items.filter(x => x.look.kind === 'playlist'))) {
    const c = clean({ ...s, targets: { all: true } });
    if (c.look.kind === 'show' && c.look.opts.source === 'custom') c.look.opts.customId = fxMap[c.look.opts.customId] || c.look.opts.customId;
    if (c.look.kind === 'playlist') c.look.steps = c.look.steps.map(x => ({ ...x, sceneId: map[x.sceneId] })).filter(x => x.sceneId);
    const item = { id: newId(), ...c, createdAt: Date.now(), imported: true };
    store.get().scenes.push(item); map[s.id] = item.id; out.push(item);
  }
  store.save();
  return out;
}

module.exports = { KINDS, init, list, get, all, save, remove, reorder, activate, deactivate, capture, skip, interrupted, stopPlaylist, migrate, runsAs, targetIds, exportable, importScenes, clean };
