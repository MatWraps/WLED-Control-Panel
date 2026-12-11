// Backups ("snapshots") of controllers and of the panel itself, with restore and compare.
// A snapshot is a folder under data/backups/<id>/:
//   meta.json                     { id, at, label, reason, auto, devices:[{ id, name, ip, mac, ver, ok, error, files }], panel }
//   <deviceId>.cfg.json           GET /json/cfg      (all settings: WiFi, LED outputs, usermods, time, sync...)
//   <deviceId>.presets.json       GET /presets.json  (saved presets and playlists on the controller)
//   <deviceId>.state.json         GET /json/state    (what it is showing right now: colors, effects, segments)
//   panel.json                    the panel's own config (groups, layout, studio, schedules, settings)
// Restore: state via POST /json/state; presets and cfg by uploading the file to /upload like WLED's own
// Security & Updates > Restore page (a cfg restore makes the controller reboot).
const fs = require('fs');
const path = require('path');
const store = require('./store');
const wled = require('./wled');

const DIR = () => path.join(store.DATA_DIR, 'backups');
const KEEP_AUTO = 40;
const PARTS = ['state', 'presets', 'cfg'];
const safeId = id => /^b[a-z0-9]+$/.test(id || '');
const devFile = (id, devId, part) => path.join(DIR(), id, `${devId.replace(/[^a-zA-Z0-9]/g, '')}.${part}.json`);
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJSON = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 1));

function base(ip) { return ip.startsWith('http') ? ip.replace(/\/$/, '') : `http://${ip}`; }

async function readDevice(dev) {
  const [cfg, presets, state] = await Promise.all([
    wled.request(dev.ip, '/json/cfg', { timeout: 5000 }),
    wled.request(dev.ip, '/presets.json', { timeout: 5000 }).catch(() => ({})), // missing on a fresh controller
    wled.request(dev.ip, '/json/state', { timeout: 5000 }),
  ]);
  return { cfg, presets, state };
}

function panelData() {
  const { devices, groups, layout, studio, schedules, settings, scenes } = store.get();
  return { devices: devices.map(({ online, lastSeen, ...d }) => d), groups, layout, studio, schedules, settings, scenes };
}

async function snapshot({ deviceIds = null, label = '', reason = 'manual', auto = false, panel = true } = {}) {
  const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  fs.mkdirSync(path.join(DIR(), id), { recursive: true });
  const devs = store.get().devices.filter(d => !deviceIds || deviceIds.includes(d.id));
  const results = await Promise.all(devs.map(async d => {
    const r = { id: d.id, name: d.name, ip: d.ip, mac: d.mac, ver: d.version || d.ver, ok: false, files: [] };
    try {
      const data = await readDevice(d);
      for (const part of PARTS) { writeJSON(devFile(id, d.id, part), data[part]); r.files.push(part); }
      r.ok = true;
      r.presetCount = Object.keys(data.presets || {}).filter(k => k !== '0').length;
      r.segCount = (data.state.seg || []).length;
    } catch (e) { r.error = e.message; }
    return r;
  }));
  if (panel) writeJSON(path.join(DIR(), id, 'panel.json'), panelData());
  const meta = { id, at: Date.now(), label: String(label || '').slice(0, 80), reason, auto: !!auto, devices: results, panel: !!panel };
  writeJSON(path.join(DIR(), id, 'meta.json'), meta);
  if (auto) prune();
  return meta;
}

function list() {
  let ids = [];
  try { ids = fs.readdirSync(DIR()).filter(safeId); } catch { return []; }
  return ids.map(id => { try { return readJSON(path.join(DIR(), id, 'meta.json')); } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at);
}
function get(id) {
  if (!safeId(id)) return null;
  try { return readJSON(path.join(DIR(), id, 'meta.json')); } catch { return null; }
}
function remove(id) {
  if (!safeId(id) || !get(id)) throw new Error('backup not found');
  fs.rmSync(path.join(DIR(), id), { recursive: true, force: true });
}
function prune() {
  const autos = list().filter(m => m.auto && !m.keep);
  for (const m of autos.slice(KEEP_AUTO)) { try { remove(m.id); } catch { /* gone */ } }
}
function setLabel(id, { label, keep }) {
  const m = get(id); if (!m) throw new Error('backup not found');
  if (label !== undefined) m.label = String(label).slice(0, 80);
  if (keep !== undefined) m.keep = !!keep;
  writeJSON(path.join(DIR(), id, 'meta.json'), m);
  return m;
}

// Upload a file the way WLED's own restore page does (multipart POST to /upload).
async function uploadFile(dev, name, obj) {
  const fd = new FormData();
  fd.append('data', new Blob([JSON.stringify(obj)], { type: 'application/json' }), name);
  const res = await fetch(base(dev.ip) + '/upload', { method: 'POST', body: fd, signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  if (!res.ok) throw new Error(res.status === 401 ? 'The controller has a settings PIN; unlock it in WLED first' : `upload failed (HTTP ${res.status})`);
  return text;
}

// The saved look, minus read-only fields; segments that didn't exist back then are removed.
async function restoreState(dev, saved) {
  const cur = await wled.request(dev.ip, '/json/state');
  const keep = ['on', 'bri', 'transition', 'mainseg', 'nl', 'udpn', 'lor'];
  const body = Object.fromEntries(keep.filter(k => saved[k] !== undefined).map(k => [k, saved[k]]));
  const savedIds = new Set((saved.seg || []).map(s => s.id));
  body.seg = [...(saved.seg || []).map(({ len, ...s }) => s), ...(cur.seg || []).filter(s => !savedIds.has(s.id)).map(s => ({ id: s.id, stop: 0 }))];
  return wled.setState(dev.ip, body);
}

async function restore(id, { deviceIds = null, parts = ['state', 'presets'], panel = false } = {}) {
  const meta = get(id);
  if (!meta) throw new Error('backup not found');
  parts = parts.filter(p => PARTS.includes(p));
  const targets = meta.devices.filter(d => d.ok && (!deviceIds || deviceIds.includes(d.id)));
  // Safety net: snapshot what's there now so this restore can be undone too.
  const before = await snapshot({ deviceIds: targets.map(d => d.id), reason: 'before-restore', label: `Before restoring "${meta.label || new Date(meta.at).toLocaleString()}"`, auto: true, panel });
  const results = [];
  for (const t of targets) {
    const dev = store.getDevice(t.id) || (t.mac && store.get().devices.find(d => d.mac === t.mac));
    const r = { id: t.id, name: t.name, done: [], errors: [] };
    if (!dev) { r.errors.push('controller is no longer in the panel'); results.push(r); continue; }
    for (const part of parts) {
      let data;
      try { data = readJSON(devFile(id, t.id, part)); } catch { r.errors.push(`${part}: not in this backup`); continue; }
      try {
        if (part === 'state') await restoreState(dev, data);
        if (part === 'presets') await uploadFile(dev, 'presets.json', data);
        if (part === 'cfg') { await uploadFile(dev, 'cfg.json', data); r.rebooting = true; }
        r.done.push(part);
      } catch (e) { r.errors.push(`${part}: ${e.message}`); }
    }
    results.push(r);
  }
  let panelRestored = false;
  if (panel && meta.panel) {
    const saved = readJSON(path.join(DIR(), id, 'panel.json'));
    const data = store.get();
    for (const k of ['groups', 'layout', 'studio', 'schedules', 'settings', 'scenes']) if (saved[k] !== undefined) data[k] = saved[k];
    // Names and LED styles come back; addresses stay current (DHCP may have moved things).
    for (const sd of saved.devices || []) {
      const d = data.devices.find(x => x.id === sd.id);
      if (d) Object.assign(d, { name: sd.name, customName: sd.customName, ledStyle: sd.ledStyle, room: sd.room });
    }
    store.save();
    panelRestored = true;
  }
  return { results, panelRestored, undoBackupId: before.id };
}

// ---------- compare a backup with what is on the controller now ----------
function flatten(o, pre = '', out = {}) {
  if (o && typeof o === 'object' && !Array.isArray(o)) { for (const [k, v] of Object.entries(o)) flatten(v, pre ? `${pre}.${k}` : k, out); }
  else if (Array.isArray(o) && o.length && o.every(x => x && typeof x === 'object')) o.forEach((v, i) => flatten(v, `${pre}[${i}]`, out));
  else out[pre] = o;
  return out;
}
const IGNORE = /^(nw\.ins\[\d+\]\.psk|ap\.psk|ota\.pwd)$|\.(len|sel)$/; // passwords are masked by WLED anyway
function diff(a, b, limit = 150) {
  const A = flatten(a), B = flatten(b), out = [];
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (IGNORE.test(k)) continue;
    if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) out.push({ path: k, was: A[k], now: B[k] });
    if (out.length >= limit) break;
  }
  return out;
}
async function compare(id, devId) {
  const meta = get(id);
  const t = meta?.devices.find(d => d.id === devId && d.ok);
  if (!t) throw new Error('that controller is not in this backup');
  const dev = store.getDevice(devId);
  if (!dev) throw new Error('controller is no longer in the panel');
  const now = await readDevice(dev);
  const saved = Object.fromEntries(PARTS.map(p => [p, readJSON(devFile(id, devId, p))]));
  const presetNames = p => Object.fromEntries(Object.entries(p || {}).filter(([k]) => k !== '0').map(([k, v]) => [k, v?.n || `Preset ${k}`]));
  const sp = presetNames(saved.presets), np = presetNames(now.presets);
  return {
    settings: diff(saved.cfg, now.cfg),
    presets: {
      added: Object.keys(np).filter(k => !sp[k]).map(k => np[k]),
      removed: Object.keys(sp).filter(k => !np[k]).map(k => sp[k]),
      changed: Object.keys(sp).filter(k => np[k] && JSON.stringify(saved.presets[k]) !== JSON.stringify(now.presets[k])).map(k => np[k]),
    },
    look: diff({ on: saved.state.on, bri: saved.state.bri, seg: saved.state.seg }, { on: now.state.on, bri: now.state.bri, seg: now.state.seg }, 60),
  };
}

// ---------- download / upload a whole backup as one file ----------
function exportBundle(id) {
  const meta = get(id);
  if (!meta) throw new Error('backup not found');
  const files = {};
  for (const d of meta.devices.filter(x => x.ok)) for (const p of PARTS) { try { files[`${d.id}.${p}`] = readJSON(devFile(id, d.id, p)); } catch { /* missing */ } }
  let panel = null;
  try { panel = readJSON(path.join(DIR(), id, 'panel.json')); } catch { /* none */ }
  return { type: 'wled-panel-backup', version: 1, meta, files, panel };
}
function importBundle(b) {
  if (!b || b.type !== 'wled-panel-backup' || !b.meta) throw new Error('That file is not a WLED Panel backup');
  const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  fs.mkdirSync(path.join(DIR(), id), { recursive: true });
  const devices = (b.meta.devices || []).map(d => ({ ...d, id: String(d.id).replace(/[^a-zA-Z0-9]/g, '') }));
  for (const d of devices) for (const p of PARTS) { const f = b.files?.[`${d.id}.${p}`]; if (f) writeJSON(devFile(id, d.id, p), f); }
  if (b.panel) writeJSON(path.join(DIR(), id, 'panel.json'), b.panel);
  const meta = { ...b.meta, id, devices, panel: !!b.panel, imported: true, auto: false };
  writeJSON(path.join(DIR(), id, 'meta.json'), meta);
  return meta;
}

// Daily automatic backup (kept with the other automatic ones, newest 40).
let dailyTimer = null;
function startDaily() {
  const run = () => {
    if (require('./backoff').heldIds().length) return; // another app is running a show: try again next hour
    const last = list().find(m => m.reason === 'daily');
    if (!last || Date.now() - last.at > 23.5 * 3600e3) snapshot({ reason: 'daily', label: 'Daily backup', auto: true }).catch(() => {});
  };
  setTimeout(run, 60e3);
  clearInterval(dailyTimer);
  dailyTimer = setInterval(run, 3600e3);
}

module.exports = { snapshot, list, get, remove, setLabel, restore, compare, exportBundle, importBundle, startDaily, PARTS, _diff: diff };
