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
const results = require('./results');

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
function cleanSeg(s, nested) {
  const o = {};
  if (s.fxName !== undefined) o.fxName = [].concat(s.fxName).map(String).slice(0, 4);
  if (s.fx !== undefined) o.fx = byte(s.fx, 0);
  if (s.palName !== undefined) o.palName = String(s.palName).slice(0, 40);
  if (s.pal !== undefined) o.pal = byte(s.pal, 0);
  if (Array.isArray(s.col)) o.col = s.col.slice(0, 3).map(rgb);
  for (const k of ['sx', 'ix', 'c1', 'c2', 'c3']) if (s[k] !== undefined) o[k] = byte(s[k], 128);
  if (['ltr', 'rtl', 'out'].includes(s.dir)) o.dir = s.dir; // a theme look's direction (lib/lookvariants.js)
  if (s.puck && typeof s.puck === 'object' && !nested) o.puck = cleanSeg(s.puck, true); // its version for puck lights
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
// A step is another scene ({ sceneId }) or a look of its own ({ name, seg }, used by the ready-made holiday nights).
function cleanSteps(steps) {
  return (Array.isArray(steps) ? steps : []).filter(x => x && (x.sceneId || (x.seg && typeof x.seg === 'object'))).slice(0, 100)
    .map(x => ({ ...(x.sceneId ? { sceneId: String(x.sceneId) } : { name: String(x.name || 'Look').slice(0, 60), seg: cleanSeg(x.seg) }), dur: Math.max(2, Math.min(86400, Math.round(Number(x.dur) || 60))) }));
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
  if (kind === 'wledPreset') {
    const out = { kind, ps: Math.max(1, Math.min(250, Math.round(Number(l.ps) || 1))) };
    // psBy: the same preset can have a different number on each controller (imported from the WLED app)
    if (l.psBy && typeof l.psBy === 'object') { out.psBy = {}; for (const [id, n] of Object.entries(l.psBy)) if (Number(n) >= 1 && Number(n) <= 250) out.psBy[String(id)] = Math.round(Number(n)); }
    return out;
  }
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
  if (s) {
    // A scene imported from a controller's WLED presets stops following the controller once you change what it does.
    if (s.wled && (c.name !== s.name || JSON.stringify(c.look) !== JSON.stringify(s.look) || JSON.stringify(c.targets) !== JSON.stringify(s.targets))) s.wled.edited = true;
    for (const k of Object.keys(s)) if (!['id', 'createdAt', 'from', 'wled'].includes(k)) delete s[k];
    Object.assign(s, c, { updatedAt: Date.now() });
  }
  else { s = { id: newId(), ...c, createdAt: Date.now() }; arr.push(s); }
  store.save();
  return withRun(s);
}
function remove(id) {
  const st = store.get();
  const gone = st.scenes.find(s => s.id === id);
  if (gone?.wled) { st.settings.wledHidden ||= []; if (!st.settings.wledHidden.includes(gone.wled.key)) st.settings.wledHidden.push(gone.wled.key); } // don't bring it back on the next scan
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
  if (!t || t.all) return store.lights().map(d => d.id);
  const ids = new Set(t.devices || []);
  for (const gid of t.groups || []) for (const m of st.groups.find(g => g.id === gid)?.members || []) ids.add(m);
  return [...ids].filter(id => st.devices.some(d => d.id === id) && !store.isSound(id)); // sound sources have no lights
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
const all = () => ({ scenes: list().map(withRun), active: activeInfo(), playlist: playlistInfo(), wled: wledStatus() });

// ---------- turning a scene on ----------
// Controllers another app (xLights, FPP...) is streaming to get the scene when that app stops (see scheduler.js).
const giveWay = (ids, state) => { const sch = require('./scheduler'); return sch.ready() ? sch.applyGivingWay(ids, state) : deps.applyToDevices(ids, state); };
const anyFailed = res => (res || []).filter(r => !r.ok).length;

// Which WLED preset number a controller should run for a "WLED preset" scene. A scene that came from the
// controllers' own presets (s.wled) only goes to controllers that have a preset with that name: the same
// number on another controller is a different preset, and running it can replace that controller's
// segments (WLED presets saved with segment bounds delete every segment they don't list).
function presetFor(s, id) {
  const L = s.look;
  if (s.wled && s.wled.psBy && !s.wled.psBy[id]) return null;
  return (L.psBy && L.psBy[id]) || L.ps;
}
const NO_PRESET = "Doesn't have this WLED preset, so it was left as it was.";
async function runPreset(s, ids) {
  const out = await Promise.all(ids.map(id => {
    const ps = presetFor(s, id);
    return ps ? giveWay([id], { ps }) : [{ id, ok: true, skipped: true, note: NO_PRESET }];
  }));
  return out.flat();
}

// opts.only: limit to these controllers (a schedule that picks its own lights).
async function activate(idOrScene, opts = {}) {
  if (!deps) throw new Error('Scenes are not ready yet');
  const s = typeof idOrScene === 'string' ? get(idOrScene) : idOrScene;
  if (!s) throw new Error('Scene not found');
  if (opts.retry) return retry(s, opts.retry);
  if (!opts.fromPlaylist) stopPlaylist();
  const everything = opts.only === 'all';
  if (everything) opts = { ...opts, only: store.lights().map(d => d.id) };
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
  else if (L.kind === 'wledPreset') res = await runPreset(s, ids);
  else if (L.kind === 'snapshot') {
    const pick = Object.keys(L.states).filter(id => !opts.only || opts.only.includes(id));
    const out = await Promise.all(pick.map(id => (store.getDevice(id) ? giveWay([id], { ...L.states[id], ...bri, live: false }) : [{ id, ok: false, error: 'controller is no longer in the panel' }])));
    res = out.flat();
  } else if (L.kind === 'show') {
    const o = { ...L.opts, deviceIds: (s.targets.all && !opts.only) || everything ? null : ids };
    if (bri.bri) o.brightness = bri.bri / 255;
    const on = await giveWay(ids, { on: true });
    const st = await show.start(o);
    extra = { run: st.run, whyStream: st.whyStream };
    res = results.merge(on, st.results || []);
  } else if (L.kind === 'playlist') {
    await startPlaylist(s, opts);
    res = R.playlist?.lastResults || [];
  }
  if (!opts.fromPlaylist) R.active = { id: s.id, name: s.name, at: Date.now() }; // a playlist stays the active scene
  const failed = anyFailed(res), waiting = (res || []).filter(r => r.waiting).length;
  return { ok: true, id: s.id, name: s.name, devices: ids.length, failed, ...(waiting ? { waiting } : {}), ...extra, runs: runsAs(s).run, results: results.named(res) };
}

// "Retry failed": send the scene again to just the controllers that didn't take it, leaving the rest alone.
async function retry(s, ids) {
  const L = s.look, show = deps.show;
  let res = [];
  if (!ids.length) return { ok: true, id: s.id, name: s.name, devices: 0, failed: 0, results: [] };
  if (L.kind === 'playlist') {
    const P = R.playlist, step = P && P.id === s.id && (P.current?.scene || get(P.current?.sceneId));
    if (!step) return activate(s, { only: ids }); // not playing any more: start it on those controllers
    const r = await retry(step, ids);
    return { ...r, id: s.id, name: s.name };
  }
  if (L.kind === 'show' && show.status().running) {
    const on = await giveWay(ids, { on: true });
    res = results.merge(on, await show.retry(ids));
  } else if (L.kind === 'show') {
    return activate(s, { only: ids });
  } else {
    const bri = s.bri ? { bri: s.bri } : {};
    if (L.kind === 'look') res = await giveWay(ids, { on: true, ...bri, live: false, seg: L.seg });
    else if (L.kind === 'off') res = await giveWay(ids, { on: false });
    else if (L.kind === 'wledPreset') res = await runPreset(s, ids);
    else if (L.kind === 'snapshot') res = (await Promise.all(ids.filter(id => L.states[id]).map(id => giveWay([id], { ...L.states[id], ...bri, live: false })))).flat();
  }
  const out = results.named(res);
  return { ok: true, id: s.id, name: s.name, devices: ids.length, failed: anyFailed(out), retried: true, results: out };
}

// Turn a scene's lights off again (a schedule's end time).
async function deactivate(idOrScene, opts = {}) {
  const s = typeof idOrScene === 'string' ? get(idOrScene) : idOrScene;
  if (!s) throw new Error('Scene not found');
  if (R.playlist && (R.playlist.id === s.id || !opts.only)) stopPlaylist();
  const ids = opts.only === 'all' ? store.lights().map(d => d.id) : opts.only && opts.only.length ? opts.only : targetIds(s.targets);
  if (['show', 'playlist'].includes(s.look.kind)) deps.show.stop();
  const res = await giveWay(ids, { on: false });
  if (R.active?.id === s.id) R.active = null;
  return { ok: true, devices: ids.length, failed: anyFailed(res), results: results.named(res) };
}

// ---------- scene playlists ----------
function shuffled(a) { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
function stopPlaylist() { if (R.playlist) { clearTimeout(R.playlist.timer); R.playlist = null; } }
async function startPlaylist(s, opts) {
  const steps = s.look.steps.filter(x => { if (x.seg) return true; const t = get(x.sceneId); return t && t.look.kind !== 'playlist'; });
  if (!steps.length) throw new Error('This playlist has no scenes in it yet');
  stopPlaylist();
  const order = steps.map((_, i) => i);
  R.playlist = { id: s.id, name: s.name, scene: s, steps, loop: s.look.loop, shuffle: s.look.shuffle, order: s.look.shuffle ? shuffled(order) : order, pos: 0, timer: null, until: 0, current: null, only: opts.only || null };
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
  const own = get(P.id) || P.scene; // a look of its own goes to the playlist's lights, at its brightness
  const sc = step.seg ? { id: `${P.id}:${P.pos}`, name: step.name, targets: own.targets, bri: own.bri, look: { kind: 'look', seg: step.seg } } : get(step.sceneId);
  P.current = { sceneId: step.sceneId || null, name: sc?.name || '(deleted scene)', dur: step.dur, scene: step.seg ? sc : undefined };
  P.until = Date.now() + step.dur * 1000;
  if (sc) { try { P.lastResults = (await activate(sc, { fromPlaylist: P.id, only: P.only })).results; P.error = null; } catch (e) { P.error = e.message; P.lastResults = []; } }
  if (R.playlist === P) P.timer = setTimeout(() => nextStep(P), step.dur * 1000);
}
async function skip() { const P = R.playlist; if (!P) throw new Error('No scene playlist is playing'); clearTimeout(P.timer); await nextStep(P); return all(); }
const playlistInfo = () => (R.playlist ? { id: R.playlist.id, name: R.playlist.name, current: R.playlist.current && { ...R.playlist.current, scene: undefined }, remaining: Math.max(0, Math.round((R.playlist.until - Date.now()) / 1000)), error: R.playlist.error || null } : null);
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

// ---------- presets saved on the controllers (WLED app) ----------
// Every preset or playlist saved on a controller becomes a scene. Presets with the same name on several controllers
// become one scene for all of them (each controller runs its own preset number). Runs after every scan, when a
// controller is added, and every 30 minutes. Controllers that don't answer keep what they had. A scene you change
// stops following the controller; one you delete stays deleted.
const presetKey = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
let syncing = null, syncingIds = null, again = null;
// One check at a time. A check that the running one doesn't cover (it only reads some controllers) runs right after.
function syncWled(opts = {}) {
  const ids = opts.deviceIds || null;
  if (!syncing) {
    syncingIds = ids;
    return (syncing = doSyncWled(opts).finally(() => { syncing = null; syncingIds = null; }));
  }
  if (!syncingIds || (ids && ids.every(id => syncingIds.includes(id)))) return syncing;
  return (again ||= syncing.catch(() => {}).then(() => { again = null; return syncWled({}); }));
}
async function doSyncWled({ deviceIds = null } = {}) {
  const st = store.get();
  st.scenes ||= [];
  const wled = require('./wled');
  const devs = store.lights().filter(d => !deviceIds || deviceIds.includes(d.id)); // a sound source's presets aren't looks
  const found = new Map(); // key -> { name, devices: { id: ps }, colors, playlist }
  const answered = new Set();
  const failed = [];
  await Promise.all(devs.map(async d => {
    let presets;
    try { presets = await wled.presets(d.ip); }
    catch (e) { failed.push({ id: d.id, name: d.name, code: e.code || 'offline', error: e.message }); return; }
    answered.add(d.id);
    for (const [k, p] of Object.entries(presets)) {
      const ps = Number(k);
      if (!(ps >= 1 && ps <= 250) || !p || typeof p !== 'object' || !Object.keys(p).length) continue;
      const name = String(p.n || '').trim().slice(0, 60) || `Preset ${ps}`;
      const key = presetKey(name);
      if (!found.has(key)) {
        const seg = Array.isArray(p.seg) ? p.seg.find(x => x && typeof x === 'object') : p.seg;
        found.set(key, { name, devices: {}, playlist: !!p.playlist, colors: (Array.isArray(seg?.col) ? seg.col : []).filter(c => Array.isArray(c) && c.some(x => x > 0)).map(hexOf) });
      }
      const f = found.get(key);
      if (!f.devices[d.id]) f.devices[d.id] = ps;
    }
  }));
  const out = { added: 0, updated: 0, removed: 0, hidden: 0, controllers: answered.size, failed };
  const known = new Set(st.devices.map(d => d.id));
  for (const s of [...st.scenes]) {
    if (!s.wled) continue;
    const f = found.get(s.wled.key);
    // Controllers not asked (or not answering) this time keep their number; the ones that answered say what they have now.
    const by = {};
    for (const [id, ps] of Object.entries(s.wled.psBy || {})) if (known.has(id) && !answered.has(id)) by[id] = ps;
    Object.assign(by, f?.devices || {});
    found.delete(s.wled.key);
    if (!Object.keys(by).length) {
      if (!s.wled.edited) { st.scenes = st.scenes.filter(x => x !== s); out.removed++; }
      continue;
    }
    const before = JSON.stringify(s.wled.psBy);
    s.wled.psBy = by;
    if (!s.wled.edited) {
      const ids = Object.keys(by);
      s.targets = { devices: ids, groups: [] };
      s.look = { kind: 'wledPreset', ps: by[ids[0]], ...(new Set(Object.values(by)).size > 1 || ids.length > 1 ? { psBy: by } : {}) };
      if (f?.colors?.length) s.colors = f.colors;
    }
    if (before !== JSON.stringify(by)) out.updated++;
  }
  const hidden = new Set(st.settings.wledHidden || []);
  for (const [key, f] of found) {
    if (hidden.has(key)) { out.hidden++; continue; }
    const ids = Object.keys(f.devices);
    st.scenes.push({
      id: newId(), name: f.name, icon: f.playlist ? '🔁' : '💾', colors: f.colors, targets: { devices: ids, groups: [] }, favorite: false,
      look: { kind: 'wledPreset', ps: f.devices[ids[0]], ...(ids.length > 1 ? { psBy: f.devices } : {}) },
      wled: { key, psBy: f.devices }, createdAt: Date.now(),
    });
    out.added++;
  }
  // Remember which controllers couldn't be read, so the Scenes page can say so (and not just "none found").
  // Controllers not asked this time keep what they had.
  const asked = new Set(devs.map(d => d.id));
  const before = (st.settings.wledSync?.failed || []).filter(x => !asked.has(x.id) && known.has(x.id));
  st.settings.wledSync = { at: Date.now(), failed: [...before, ...failed] };
  st.settings.wledSyncedAt = Date.now();
  store.save();
  return out;
}
// "Bring back" on the Scenes page: presets you deleted come back on the next check.
function unhideWled() {
  const st = store.get();
  const n = (st.settings.wledHidden || []).length;
  st.settings.wledHidden = [];
  store.save();
  return n;
}
function wledStatus() {
  const st = store.get();
  const known = new Set(store.lights().map(d => d.id));
  return { at: st.settings.wledSync?.at || st.settings.wledSyncedAt || null, failed: (st.settings.wledSync?.failed || []).filter(x => known.has(x.id)), hidden: (st.settings.wledHidden || []).length };
}
let syncTimer = null;
function startWledSync(everyMs = 30 * 60e3) { clearInterval(syncTimer); syncTimer = setInterval(() => syncWled().catch(() => {}), everyMs); }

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

module.exports = { syncWled, unhideWled, startWledSync, KINDS, init, list, get, all, save, remove, reorder, activate, deactivate, capture, skip, interrupted, stopPlaylist, migrate, runsAs, targetIds, exportable, importScenes, clean };
