// "Give way" to other apps. When xLights, Falcon Player (FPP), Home Assistant, Hyperion or any other app streams
// pixels to a controller, the panel steps back from that controller so the show runs smoothly:
//  - the live preview closes its connection to it (that WebSocket is the heaviest thing the panel asks of a controller)
//  - Home and the open sheet are answered from the panel's memory instead of asking the controller every few seconds
//  - Big shows (streamed or native), playlists and schedules leave it alone; a schedule that comes due is kept and
//    applied when the other app stops
//  - health checks drop to one tiny /json/info every 15 s (needed to see when the other app stops) and daily backups wait
// It comes back on its own once the controller has been out of realtime mode for two checks in a row.
//
// Detection: WLED's /json/info says live:true while it is in realtime mode, lm = which protocol (E1.31, DDP, Art-Net...)
// and lip = the IP address of whoever is sending. If that address isn't this computer, it is another app.
const os = require('os');
const store = require('./store');

const T = { confirm: 4000 }; // re-check this long after the first sighting (WLED stays "live" ~2.5 s after a stream ends)
const CLEAR_CHECKS = 2;    // non-live checks in a row before the panel comes back

const H = new Map();       // devId -> { since, lm, lip, clear }
const pending = new Map(); // devId -> first sighting { at, lm, lip } waiting for confirmation
const seen = new Map();    // devId -> { lm, lip } while give-way is off: still shown in the UI
const learned = new Set(); // own addresses seen from inside a container (Docker bridge), learned from our own streams
let isOurs = () => false;  // set by the server: is the panel itself streaming to this controller right now?
let recheck = null;        // set by perf: (devId) => poll that controller once more
const listeners = new Set();

function enabled() { return store.get().settings?.giveWay !== false; }
function setEnabled(on) {
  store.get().settings.giveWay = !!on;
  store.save();
  if (!on) for (const id of [...H.keys()]) release(id);
}

let ownCache = null, ownAt = 0;
function ownIps() {
  if (ownCache && Date.now() - ownAt < 60e3) return ownCache;
  ownCache = new Set(['127.0.0.1']);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' || a.family === 4) ownCache.add(a.address);
  ownAt = Date.now();
  return ownCache;
}
const hostOf = ip => String(ip || '').replace(/^https?:\/\//, '').replace(/[:/].*$/, '');
const sameNet = (a, b) => a.split('.').slice(0, 3).join('.') === b.split('.').slice(0, 3).join('.');

/** Is this realtime stream coming from another app (not from this panel)? */
function external(dev, info) {
  if (!info?.live) return false;
  const lip = String(info.lip || '');
  if (!lip) return !isOurs(dev.id); // old WLED without lip: trust what the panel knows it is doing
  if (ownIps().has(lip) || learned.has(lip)) return false;
  // The panel streams to it, but the sender address isn't one of ours. If this computer has no address on the
  // controller's network, we are inside a container and that address is ours as seen from outside: remember it.
  const host = hostOf(dev.ip);
  if (isOurs(dev.id) && !H.has(dev.id) && ![...ownIps()].some(a => sameNet(a, host))) { learned.add(lip); return false; }
  return true;
}

/** Called with every /json/info the panel reads from a controller. */
function observe(dev, info) {
  if (!dev || !info) return;
  const ext = external(dev, info);
  const h = H.get(dev.id);
  if (h) {
    if (ext) { h.clear = 0; h.lm = info.lm || h.lm; h.lip = info.lip || h.lip; h.last = Date.now(); }
    else if (++h.clear >= CLEAR_CHECKS) release(dev.id);
    return;
  }
  if (!ext) { pending.delete(dev.id); seen.delete(dev.id); return; }
  if (!enabled()) { seen.set(dev.id, { lm: info.lm || '', lip: info.lip || '' }); return; }
  const p = pending.get(dev.id);
  if (p && Date.now() - p.at >= T.confirm - 500) { pending.delete(dev.id); hold(dev.id, info); return; }
  if (!p) {
    pending.set(dev.id, { at: Date.now() });
    if (recheck) setTimeout(() => recheck(dev.id), T.confirm).unref?.();
  }
}

function hold(id, info) {
  H.set(id, { since: Date.now(), last: Date.now(), lm: info.lm || '', lip: info.lip || '', clear: 0 });
  for (const fn of listeners) { try { fn('hold', id); } catch { /* keep going */ } }
}
function release(id) {
  if (!H.delete(id)) return;
  for (const fn of listeners) { try { fn('release', id); } catch { /* keep going */ } }
}

function held(id) { return H.has(id); }
function heldIds() { return [...H.keys()]; }
function info(id) { const h = H.get(id); return h ? { since: h.since, lm: h.lm, lip: h.lip } : null; }
function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function setOursCheck(fn) { isOurs = fn; }
function setRecheck(fn) { recheck = fn; }

/** Words for the UI: "E1.31 from 192.168.1.20". */
function describe(id) {
  const h = H.get(id) || seen.get(id);
  if (!h) return null;
  return [h.lm || 'realtime', h.lip ? 'from ' + h.lip : ''].filter(Boolean).join(' ');
}

function status() {
  return { enabled: enabled(), held: [...H.entries()].map(([id, h]) => ({ id, since: h.since, lm: h.lm, lip: h.lip })) };
}

function _reset() { H.clear(); pending.clear(); learned.clear(); seen.clear(); }

module.exports = { observe, held, heldIds, info, describe, status, onChange, setOursCheck, setRecheck, enabled, setEnabled, external, ownIps, _reset, T, CLEAR_CHECKS };
