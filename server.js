// WLED Panel server: serves the UI and proxies/fans out WLED JSON API calls.
// Config via env (Home Assistant add-on friendly): PORT, HOST, WLED_PANEL_DATA, WLED_SCAN_SUBNETS ("192.168.1,10.0.0").
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const wled = require('./lib/wled');
const lookvariants = require('./lib/lookvariants');
const { discover, localSubnets } = require('./lib/discovery');
const holidays = require('./lib/holidays');
const live = require('./lib/live');
const audio = require('./lib/audio');
const hardware = require('./lib/hardware');
const show = require('./lib/show');
const mapper = require('./lib/mapper');
const studio = require('./lib/studio');
const scheduler = require('./lib/scheduler');
const backup = require('./lib/backup');
const perf = require('./lib/perf');
const auth = require('./lib/auth');
const pcaudio = require('./lib/pcaudio');
pcaudio.onFrame(f => show.audioFrame(f)); // PC sound drives the panel's own sound effects too
const musicAssistant = require('./lib/musicassistant');
const drive = require('./lib/drive');
const media = require('./lib/media');
const matrix = require('./lib/matrix');
const hass = require('./lib/hass');
const scenes = require('./lib/scenes');
const updater = require('./lib/updater');
const results = require('./lib/results');
const langs = require('./lib/langs');

// Take an automatic backup of these controllers before the panel changes their settings, at most once per
// controller every 10 minutes (so flipping a toggle a few times doesn't pile up backups).
const lastAuto = new Map();
async function autoBackup(ids, reason, label) {
  const due = ids.filter(id => Date.now() - (lastAuto.get(id) || 0) > 10 * 60e3);
  if (!due.length) return null;
  due.forEach(id => lastAuto.set(id, Date.now()));
  try { return await backup.snapshot({ deviceIds: due, reason, label, auto: true, panel: false }); } catch { return null; }
}

const PORT = Number(process.env.PORT || 8790);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.gif': 'image/gif', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

store.load();
// Advanced options (Settings): new installs start simple. Anyone upgrading who already has controllers keeps
// every tool on screen, so nobody loses a feature they were using.
if (store.get().settings.advanced === undefined) { store.get().settings.advanced = store.get().devices.length > 0; store.save(); }
show.setApplier(applyToDevices); // native Big shows send effect numbers through the same path as the Effects tab
show.setSkip(() => matrix.streamingIds()); // a matrix showing a picture keeps it while a Big show runs on the rest
require('./lib/matrixfx').setTimeZone(() => require('./lib/scheduler').tzOf());
// Give way to other apps (xLights, FPP...) that stream to a controller. The panel's own streams don't count.
const backoff = require('./lib/backoff');
backoff.setOursCheck(id => {
  const sh = show.status(), mp = mapper.status();
  return (sh.running && sh.run === 'stream' && sh.targets.some(t => t.id === id)) || (mp.active && mp.devices.some(t => t.id === id)) || matrix.streamingIds().includes(id);
});
matrix.setup({ applier: (...a) => applyToDevices(...a), held: id => backoff.held(id) });
scenes.init({ applyToDevices: (...a) => applyToDevices(...a), show }); // also moves old presets/playlists over to scenes, once
const lastState = new Map(); // devId -> last /json/state seen, answered from here while giving way
let scanState = { running: false, lastRun: null, found: 0, error: null };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 50e6) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

async function readRaw(req, max = 30e6) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw new Error(`File is over ${Math.round(max / 1e6)} MB`); chunks.push(c); }
  return Buffer.concat(chunks);
}
function sendGif(res, bytes) {
  res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'max-age=3600' });
  res.end(bytes);
}

async function runScan(opts = {}) {
  if (scanState.running) return scanState;
  scanState = { running: true, lastRun: Date.now(), found: 0, error: null };
  try {
    const envSubnets = (process.env.WLED_SCAN_SUBNETS || '').split(',').map(s => s.trim()).filter(Boolean);
    const before = store.get().devices.map(d => d.id);
    const devices = await discover({ subnets: opts.subnets || envSubnets, skipSweep: opts.skipSweep });
    const seen = new Set(devices.map(d => store.upsertDevice(d).id));
    scanState.found = devices.length;
    scanState.added = store.get().devices.filter(d => seen.has(d.id) && !before.includes(d.id)).map(d => ({ id: d.id, name: d.name }));
    // Controllers the panel already knew that the scan didn't find: check them at their saved address before
    // calling them missing (mDNS can be slow, and a controller on another subnet isn't swept).
    const rest = await recheck(before.filter(id => !seen.has(id)));
    scanState.missing = rest.filter(r => !r.ok);
    try { scanState.presets = await scenes.syncWled(); } catch { /* best effort */ } // presets saved in the WLED app become scenes
  } catch (e) {
    scanState.error = e.message;
  } finally {
    scanState.running = false;
  }
  return scanState;
}

// Ask controllers at their saved address whether they're there. Used after a scan and by "Retry failed".
async function recheck(ids) {
  return results.named(await Promise.all(ids.map(async id => {
    const dev = store.getDevice(id);
    if (!dev) return { id, ok: false, error: 'not in the panel any more' };
    try {
      const info = await wled.request(dev.ip, '/json/info', { timeout: 2500, retries: 1 });
      if (!info || !info.leds) throw new Error('not a WLED controller');
      Object.assign(dev, { online: true, lastSeen: Date.now() });
      return { id, ok: true, ip: dev.ip };
    } catch (e) {
      dev.online = false;
      return { id, ok: false, ip: dev.ip, error: e.message };
    }
  })));
}

/** Apply a state to every member of a group in parallel. Effect/palette names are resolved per device. */
async function applyToDevices(ids, state) {
  const out = await Promise.all(ids.map(async id => {
    const dev = store.getDevice(id);
    if (!dev) return { id, ok: false, error: 'unknown device' };
    try {
      let payload = await expandAllSegments(dev, await resolveNames(dev, lookvariants.pickVariant(dev, state)));
      const d = await lookvariants.applyDirection(dev, payload, () => wled.request(dev.ip, '/json/state'));
      payload = d.state;
      if (d.changed) store.save();
      const s = await wled.setState(dev.ip, payload);
      rememberSegments(dev, s); lastState.set(dev.id, s);
      dev.online = true;
      return { id, ok: true, state: s };
    } catch (e) {
      return { id, ok: false, error: e.message };
    }
  }));
  return results.named(out);
}

// A `seg` object without an id means "every segment on the device". WLED itself only applies that to
// *selected* segments, so expand it into one entry per segment id.
const segCache = new Map();
function rememberSegments(dev, state) {
  if (state && Array.isArray(state.seg)) segCache.set(dev.id, state.seg.map(s => s.id));
}
async function expandAllSegments(dev, state) {
  if (!state.seg || Array.isArray(state.seg) || state.seg.id !== undefined) return state;
  if (!segCache.has(dev.id)) rememberSegments(dev, await wled.request(dev.ip, '/json/state'));
  const ids = segCache.get(dev.id) || [0];
  return { ...state, seg: ids.map(id => ({ ...state.seg, id })) };
}

// Cache of effect/palette names per device so name-based presets work across WLED versions.
const nameCache = new Map();
async function names(dev) {
  const hit = nameCache.get(dev.id);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit;
  const [effects, palettes] = await Promise.all([wled.request(dev.ip, '/json/eff'), wled.request(dev.ip, '/json/pal')]);
  const entry = { effects, palettes, at: Date.now() };
  nameCache.set(dev.id, entry);
  return entry;
}

function findName(list, wanted) {
  for (const w of [].concat(wanted)) {
    const norm = n => String(n).replace(/^\*\s*/, '').replace(/@.*$/, '').trim().toLowerCase();
    const i = list.findIndex(n => norm(n) === norm(w));
    if (i >= 0) return i;
  }
  return -1;
}

// Accepts { fxName: "Chase 3" | ["Twinklefox","Twinkle"], palName: "Colors Only" } on the state or its segments.
async function resolveNames(dev, state) {
  const needs = JSON.stringify(state).includes('Name"');
  if (!needs) return state;
  const { effects, palettes } = await names(dev);
  const fix = obj => {
    const o = { ...obj };
    if (o.fxName !== undefined) { const i = findName(effects, o.fxName); if (i >= 0) o.fx = i; delete o.fxName; }
    if (o.palName !== undefined) { const i = findName(palettes, o.palName); if (i >= 0) o.pal = i; delete o.palName; }
    return o;
  };
  const out = fix(state);
  if (Array.isArray(out.seg)) out.seg = out.seg.map(fix);
  else if (out.seg) out.seg = fix(out.seg);
  return out;
}

async function api(req, res, parts) {
  const method = req.method;
  const [resource, id, sub] = parts;

  if (resource === 'health') return send(res, 200, { ok: true, version: require('./package.json').version });

  // Installed-app helpers (see packaging/launcher.js). Quitting is only allowed from this computer itself.
  if (resource === 'app') {
    const loopback = /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '') && !req.headers['x-forwarded-for'];
    if (!id && method === 'GET') return send(res, 200, { packaged: process.env.WLED_PANEL_APP === '1', canQuit: process.env.WLED_PANEL_APP === '1' && loopback, version: require('./package.json').version, dataDir: loopback ? store.DATA_DIR : undefined });
    if (id === 'quit' && method === 'POST') {
      if (!loopback) return send(res, 403, { error: 'The panel can only be stopped from the computer it runs on.' });
      send(res, 200, { ok: true });
      console.log('Stop requested from the panel. Shutting down.');
      setTimeout(() => process.exit(0), 300);
      return;
    }
  }

  // In-app updates (lib/updater.js): check GitHub Releases, install for the desktop/Pi app.
  if (resource === 'update') {
    if (!id && method === 'GET') return send(res, 200, updater.status());
    if (!id && method === 'PUT') return send(res, 200, updater.setSettings(await readBody(req)));
    if (id === 'check' && method === 'POST') return send(res, 200, await updater.check({ force: true }));
    if (id === 'apply' && method === 'POST') {
      try {
        return send(res, 200, await updater.apply({ restart: info => { server.close(); updater.restartInto(info); } }));
      } catch (e) { return send(res, 409, { error: e.message }); }
    }
  }

  if (resource === 'devices') {
    if (!id && method === 'GET') return send(res, 200, store.get().devices);
    if (!id && method === 'POST') { // manual add by IP/hostname
      const { ip } = await readBody(req);
      if (!ip) return send(res, 400, { error: 'ip required' });
      const info = await wled.probe(ip, 3000);
      if (!info) return send(res, 404, { error: `No WLED device answered at ${ip}` });
      const added = store.upsertDevice(await wled.describe(ip, info, 'manual'));
      scenes.syncWled({ deviceIds: [added.id] }).catch(() => {}); // its WLED presets become scenes
      return send(res, 200, added);
    }
    if (id === 'recheck' && method === 'POST') { // "Retry failed" after a scan: are these controllers there now?
      const r = await recheck(((await readBody(req)).ids || []).filter(x => store.getDevice(x)));
      store.save();
      return send(res, 200, { results: r });
    }
    const dev = id && store.getDevice(id);
    if (!dev) return send(res, 404, { error: 'device not found' });
    if (!sub && method === 'DELETE') { store.removeDevice(id); return send(res, 200, { ok: true }); }
    if (!sub && method === 'PATCH') {
      const body = await readBody(req);
      let wroteToDevice = false, deviceError = null;
      if (typeof body.name === 'string' && body.name.trim()) {
        const name = body.name.trim().slice(0, 32); // WLED's Server description holds 32 characters
        if (body.writeToDevice) {
          await autoBackup([dev.id], 'before-rename', `Before renaming ${dev.name} to ${name}`);
          try {
            await wled.request(dev.ip, '/json/cfg', { method: 'POST', body: { id: { name } } });
            wroteToDevice = true;
            Object.assign(dev, { name, description: name, customName: false });
          } catch (e) { deviceError = e.message; }
        }
        if (!wroteToDevice) { dev.name = name; dev.customName = true; }
      }
      if (body.resetName) { // go back to the name from the controller
        dev.customName = false;
        try { Object.assign(dev, await wled.describe(dev.ip, await wled.request(dev.ip, '/json/info'), dev.source, dev.mdnsName), { id: dev.id }); } catch { /* offline */ }
      }
      if (body.ledStyle && typeof body.ledStyle === 'object') {
        dev.ledStyle = { ...(dev.ledStyle || {}) };
        for (const [k, v] of Object.entries(body.ledStyle)) {
          if (v && hardware.STYLES[v]) dev.ledStyle[k] = v; else delete dev.ledStyle[k];
        }
      }
      if (body.room !== undefined) dev.room = body.room;
      if (body.role !== undefined) { // 'sound' = sound source with no lights of its own (issue #20)
        if (body.role === 'sound') dev.role = 'sound'; else delete dev.role;
        delete dev.soundHint; // asked once: don't suggest it again
      }
      if (body.soundHint === 'dismissed') dev.soundHint = 'dismissed';
      store.save();
      return send(res, 200, { ...dev, wroteToDevice, deviceError });
    }
    if (sub === 'hardware' && method === 'GET') {
      try { return send(res, 200, await hardware.read(dev)); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (sub === 'full' && method === 'GET') {
      try {
        const all = await wled.getAll(dev.ip);
        rememberSegments(dev, all.state); lastState.set(dev.id, all.state); backoff.observe(dev, all.info);
        dev.online = true; dev.lastSeen = Date.now();
        if (!dev.customName && all.info) {
          const fresh = await wled.describe(dev.ip, all.info, dev.source, dev.mdnsName);
          if (fresh.name !== dev.name || fresh.description !== dev.description) {
            Object.assign(dev, { name: fresh.name, description: fresh.description, mdnsName: fresh.mdnsName });
            store.save();
          }
        }
        return send(res, 200, all);
      } catch (e) {
        dev.online = false;
        return send(res, 502, { error: e.message });
      }
    }
    if (sub === 'state' && method === 'GET') {
      if (backoff.held(dev.id) && lastState.has(dev.id)) return send(res, 200, { ...lastState.get(dev.id), givingWay: true });
      try { const s = await wled.request(dev.ip, '/json/state'); lastState.set(dev.id, s); dev.online = true; return send(res, 200, s); }
      catch (e) { dev.online = false; return send(res, 502, { error: e.message }); }
    }
    if (sub === 'state' && method === 'POST') {
      const [r] = await applyToDevices([id], await readBody(req));
      return send(res, r.ok ? 200 : 502, r.ok ? r.state : { error: r.error });
    }
    if (sub === 'audio' && method === 'GET') {
      try { return send(res, 200, await audio.status(dev)); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (sub === 'audio' && method === 'POST') {
      const { role, port } = await readBody(req);
      await autoBackup([dev.id], 'before-audio', `Before changing audio sync on ${dev.name}`);
      try { return send(res, 200, await audio.setRole(dev, role, port || audio.DEFAULT_PORT)); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (sub === 'restart' && method === 'POST') { // e.g. so a light that booted with sound sync Off opens its listener
      try { const r = await audio.restart(dev); pcaudio.restarted(dev.id); return send(res, 200, r); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (sub === 'listeners' && method === 'GET') { // sound source: which controllers take its sound
      try { return send(res, 200, await audio.listeners(dev, store.lights().filter(d => d.id !== dev.id))); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (sub === 'audio-effects' && method === 'GET') return send(res, 200, await audio.audioEffects(dev));
    if (sub === 'sync' && method === 'POST') { // native WLED UDP sync toggles
      const { send: s, recv } = await readBody(req);
      const r = await wled.setState(dev.ip, { udpn: { send: !!s, recv: recv !== false } });
      return send(res, 200, r);
    }
  }

  if (resource === 'drive' && method === 'GET') return send(res, 200, drive.status()); // native vs streamed, per controller
  if (resource === 'giveway') { // step back while another app (xLights, FPP...) streams to a controller
    if (method === 'GET') return send(res, 200, backoff.status());
    if (method === 'PUT') { backoff.setEnabled((await readBody(req)).enabled !== false); return send(res, 200, backoff.status()); }
  }

  if (resource === 'show') {
    // Layout-wide matrix shows streamed over DDP.
    try {
      if (!id && method === 'GET') return send(res, 200, show.status());
      if (['start', 'stop', 'playlist'].includes(id)) scenes.interrupted(); // started or stopped by hand: a scene playlist steps aside
      if (id === 'start' && method === 'POST') { const b = await readBody(req); if (mapper.status().active) mapper.stop(); const st = await show.start(b); return send(res, 200, { ...st, results: results.named(st.results) }); }
      if (id === 'update' && method === 'POST') return send(res, 200, await show.update(await readBody(req)));
      if (id === 'stop' && method === 'POST') return send(res, 200, show.stop());
      if (id === 'retry' && method === 'POST') { const r = results.named(await show.retry((await readBody(req)).ids || [])); return send(res, 200, { ...show.status(), results: r }); }
      if (id === 'lights' && method === 'POST') { const st = await show.setLights((await readBody(req)).skip); return send(res, 200, st.results ? { ...st, results: results.named(st.results) } : st); }
      if (id === 'resync' && method === 'POST') { await show.syncTimebase(); return send(res, 200, show.status()); }
      if (id === 'playlist' && method === 'POST') {
        const { playlistId } = await readBody(req);
        const pl = studio.get('playlists', playlistId);
        if (!pl) return send(res, 404, { error: 'playlist not found' });
        return send(res, 200, await show.playPlaylist(pl));
      }
      if (id === 'skip' && method === 'POST') return send(res, 200, await show.skip());
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'scenes') {
    // Scenes: saved looks (theme looks, Big shows, "what's on now", WLED presets, playlists). See lib/scenes.js.
    try {
      if (!id && method === 'GET') return send(res, 200, scenes.all());
      if (!id && method === 'POST') return send(res, 200, scenes.save(await readBody(req)));
      if (id === 'capture' && method === 'POST') {
        const b = await readBody(req);
        const draft = await scenes.capture(b);
        return send(res, 200, b.save ? scenes.save({ ...draft, ...(b.name ? { name: b.name } : {}), icon: b.icon }) : draft);
      }
      if (id === 'sync-wled' && method === 'POST') return send(res, 200, { ...(await scenes.syncWled()), ...scenes.all() });
      if (id === 'wled-unhide' && method === 'POST') { const back = scenes.unhideWled(); return send(res, 200, { back, ...(await scenes.syncWled()), ...scenes.all() }); }
      if (id === 'order' && method === 'PUT') return send(res, 200, scenes.reorder((await readBody(req)).ids || []));
      if (id === 'skip' && method === 'POST') return send(res, 200, await scenes.skip());
      if (id === 'stop' && method === 'POST') { scenes.interrupted(); return send(res, 200, scenes.all()); }
      const sc = scenes.get(id);
      if (!sc) return send(res, 404, { error: 'scene not found' });
      if (!sub && method === 'GET') return send(res, 200, { ...sc, runs: scenes.runsAs(sc) });
      if (!sub && method === 'PUT') return send(res, 200, scenes.save(await readBody(req), id));
      if (!sub && method === 'DELETE') { scenes.remove(id); return send(res, 200, { ok: true }); }
      if (sub === 'activate' && method === 'POST') {
        const b = await readBody(req);
        if (Array.isArray(b.retry)) return send(res, 200, await scenes.activate(id, { retry: b.retry.filter(x => store.getDevice(x)) })); // only the ones that failed
        if (mapper.status().active) mapper.stop();
        return send(res, 200, await scenes.activate(id));
      }
      if (sub === 'off' && method === 'POST') return send(res, 200, await scenes.deactivate(id));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'lang') {
    // Your own translations (lib/langs.js): GET = download a complete file, PUT = import one, DELETE = back to built-in.
    if (method === 'GET') {
      const code = id && langs.validCode(id) ? id : null;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="wled-panel-${code || 'new-language'}.json"` });
      return res.end(JSON.stringify(langs.exportFile(code), null, 1) + '\n');
    }
    if (method === 'PUT') {
      try { return send(res, 200, langs.importFile(await readBody(req), id)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (method === 'DELETE') return send(res, 200, { removed: langs.remove(id) });
  }
  if (resource === 'ui') {
    // Panel-wide display choices. advanced = show the power tools (Big show, Create, mapping, matrix...).
    // Hiding them never stops anything: scenes and schedules that use them keep running.
    const st = store.get().settings;
    if (method === 'GET') return send(res, 200, { advanced: st.advanced !== false });
    if (method === 'PUT') {
      const b = await readBody(req);
      if (typeof b.advanced === 'boolean') { st.advanced = b.advanced; store.save(); }
      return send(res, 200, { advanced: st.advanced !== false });
    }
  }

  if (resource === 'setup') {
    // First-run guide: shown once, until it is finished or skipped.
    const st = store.get().settings;
    if (method === 'GET') return send(res, 200, { done: !!st.setupDone, devices: store.get().devices.length, scenes: store.get().scenes.length });
    if (method === 'PUT') { st.setupDone = (await readBody(req)).done !== false; store.save(); return send(res, 200, { done: st.setupDone }); }
  }

  if (resource === 'studio') {
    // Create-your-own effects, presets and playlists + sharing.
    try {
      if (id === 'export' && method === 'POST') return send(res, 200, await studio.exportBundle(await readBody(req)));
      if (id === 'import' && method === 'POST') return send(res, 200, await studio.importBundle(await readBody(req)));
      if (!id && method === 'GET') return send(res, 200, store.get().studio);
      if (!studio.KINDS[id]) return send(res, 404, { error: 'not found' });
      if (!sub && method === 'GET') return send(res, 200, studio.list(id));
      if (!sub && method === 'POST') return send(res, 200, studio.save(id, await readBody(req)));
      const item = sub && studio.get(id, sub);
      if (!item) return send(res, 404, { error: 'not found' });
      if (method === 'GET') return send(res, 200, item);
      if (method === 'PUT') return send(res, 200, studio.save(id, await readBody(req), sub));
      if (method === 'DELETE') { studio.remove(id, sub); return send(res, 200, { ok: true }); }
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'backups') {
    try {
      if (!id && method === 'GET') return send(res, 200, backup.list());
      if (!id && method === 'POST') { const b = await readBody(req); return send(res, 200, await backup.snapshot({ deviceIds: b.deviceIds || null, label: b.label, panel: b.panel !== false })); }
      if (id === 'import' && method === 'POST') return send(res, 200, backup.importBundle(await readBody(req)));
      if (!backup.get(id)) return send(res, 404, { error: 'backup not found' });
      if (!sub && method === 'GET') return send(res, 200, backup.get(id));
      if (!sub && method === 'PATCH') return send(res, 200, backup.setLabel(id, await readBody(req)));
      if (!sub && method === 'DELETE') { backup.remove(id); return send(res, 200, { ok: true }); }
      if (sub === 'restore' && method === 'POST') return send(res, 200, await backup.restore(id, await readBody(req)));
      if (sub === 'compare' && method === 'GET') return send(res, 200, await backup.compare(id, new URL(req.url, 'http://x').searchParams.get('device')));
      if (sub === 'download' && method === 'GET') {
        const m = backup.get(id);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="wled-backup-${new Date(m.at).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json"` });
        return res.end(JSON.stringify(backup.exportBundle(id)));
      }
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'media') {
    // Picture & GIF library for matrix panels (see lib/media.js).
    try {
      const q = new URL(req.url, 'http://x').searchParams;
      if (!id && method === 'GET') return send(res, 200, media.list());
      if (!id && method === 'POST') { // body: GIF bytes (the browser converts other picture types first)
        const name = decodeURIComponent(String(req.headers['x-name'] || 'Picture'));
        return send(res, 200, media.add(await readRaw(req), { name, source: String(req.headers['x-source'] || 'upload').slice(0, 12) }));
      }
      if (id === 'catalog' && !sub && method === 'GET') return send(res, 200, await media.catalog({ refresh: !!q.get('refresh') }));
      if (id === 'catalog' && sub === 'add' && method === 'POST') return send(res, 200, await media.addFromCatalog(await readBody(req)));
      if (id === 'catalog' && sub === 'gif' && method === 'GET') return sendGif(res, await media.catalogGif(q.get('ref')));
      if (id === 'catalog' && sub === 'url' && method === 'PUT') return send(res, 200, media.setCatalogUrl((await readBody(req)).url));
      if (id === 'fetch' && method === 'GET') { // a picture from a link, handed to the browser to fit and convert
        const r = await media.fetchLink(q.get('url'));
        res.writeHead(200, { 'Content-Type': r.type, 'X-Name': encodeURIComponent(r.name), 'Cache-Control': 'no-store' });
        return res.end(r.bytes);
      }
      if (id === 'export' && method === 'GET') {
        const ids = (q.get('ids') || '').split(',').filter(Boolean);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="wled-panel-pictures.json"' });
        return res.end(JSON.stringify(media.exportPack(ids)));
      }
      if (id === 'import' && method === 'POST') return send(res, 200, media.importPack(await readBody(req)));
      if (id === 'bake' && method === 'POST') { const b = await readBody(req); return send(res, 200, matrix.bakeToLibrary(b.deviceId ? store.getDevice(b.deviceId) : null, b)); }
      const mid = String(id).replace(/\.gif$/, '');
      if (!media.get(mid)) return send(res, 404, { error: 'picture not found' });
      if (method === 'GET') return sendGif(res, media.gifBytes(mid));
      if (method === 'PATCH') return send(res, 200, media.rename(mid, (await readBody(req)).name));
      if (method === 'DELETE') { media.remove(mid); return send(res, 200, { ok: true }); }
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'matrix') {
    // Matrix panels: pictures, GIFs, WLED's 2D effects and the panel's own matrix effects.
    try {
      if (!id && method === 'GET') { // which controllers are matrices
        const out = await Promise.all(store.lights().map(async d => {
          if (backoff.held(d.id)) return d.matrix ? { id: d.id, name: d.name, w: d.matrix.w, h: d.matrix.h, held: true } : null;
          try { const x = await matrix.describe(d); return x.isMatrix ? { id: d.id, name: d.name, w: x.w, h: x.h, native: x.native.ok } : null; } catch { return d.matrix ? { id: d.id, name: d.name, w: d.matrix.w, h: d.matrix.h, offline: true } : null; }
        }));
        store.save();
        return send(res, 200, { devices: out.filter(Boolean), playing: matrix.all() });
      }
      if (id === 'effects' && method === 'GET') return send(res, 200, require('./lib/matrixfx').list());
      const dev = store.getDevice(id);
      if (!dev) return send(res, 404, { error: 'device not found' });
      if (!sub && method === 'GET') return send(res, 200, await matrix.describe(dev));
      if (sub === 'effects2d' && method === 'GET') return send(res, 200, await matrix.effects2d(dev));
      if (sub === 'files' && method === 'GET') return send(res, 200, { files: await matrix.listFiles(dev) });
      if (sub === 'files' && method === 'DELETE') { const { name } = await readBody(req); return send(res, 200, await matrix.deleteFile(dev, name)); }
      if (sub === 'play-file' && method === 'POST') { const b = await readBody(req); return send(res, 200, await matrix.playFile(dev, b.name, b)); }
      if (sub === 'play' && method === 'POST') { if (mapper.status().active) mapper.stop(); return send(res, 200, await matrix.play(dev, await readBody(req))); }
      if (sub === 'adjust' && method === 'POST') return send(res, 200, await matrix.adjust(dev, await readBody(req)));
      if (sub === 'stop' && method === 'POST') return send(res, 200, await matrix.stop(dev));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'pcaudio') {
    // This computer as the audio source: the browser posts analysed frames, the panel sends WLED audio sync packets.
    try {
      if (!id && method === 'GET') return send(res, 200, pcaudio.status());
      if (id === 'frame' && method === 'POST') return send(res, 200, pcaudio.frame(await readBody(req)));
      if (id === 'start' && method === 'POST') return send(res, 200, await pcaudio.start(await readBody(req), { beforeChange: ids => autoBackup(ids, 'before-audio', 'Before switching to PC audio') }));
      if (id === 'stop' && method === 'POST') return send(res, 200, pcaudio.stop(await readBody(req)));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'ma') {
    // Music Assistant (Home Assistant) as the sound source: the panel joins it as a Sendspin player.
    try {
      if (!id && method === 'GET') return send(res, 200, musicAssistant.status());
      if (!id && method === 'PUT') return send(res, 200, musicAssistant.configure(await readBody(req)));
      if (id === 'discover' && method === 'GET') return send(res, 200, { servers: await musicAssistant.discoverServers() });
      if (id === 'start' && method === 'POST') return send(res, 200, await musicAssistant.startNow());
      if (id === 'stop' && method === 'POST') return send(res, 200, musicAssistant.stopNow());
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'homeassistant') { // the panel as a device in Home Assistant (MQTT discovery), see lib/hass.js
    try {
      if (!id && method === 'GET') return send(res, 200, hass.status());
      if (!id && method === 'PUT') return send(res, 200, await hass.setSettings(await readBody(req)));
      if (id === 'republish' && method === 'POST') { hass.sync(true); return send(res, 200, hass.status()); }
      if (id === 'run' && method === 'POST') { const b = await readBody(req); return send(res, 200, await hass.runLook(b.kind, b.id)); }
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'security') {
    if (method === 'GET') return send(res, 200, auth.status(req));
    if (method === 'PUT') { try { auth.set(await readBody(req)); return send(res, 200, auth.status(req)); } catch (e) { return send(res, 400, { error: e.message }); } }
  }

  if (resource === 'troubleshoot' && method === 'GET') { // plain-language findings + the bug-report text (lib/diagnose.js, lib/report.js)
    const q = new URL(req.url, 'http://x').searchParams;
    if (q.get('refresh')) await perf.poll();
    if (id === 'report') { const rp = require('./lib/report'), text = rp.build({ names: q.get('names') === '1' }); return send(res, 200, { text, issue: rp.issueUrl(text) }); }
    return send(res, 200, require('./lib/diagnose').diagnose());
  }

  if (resource === 'performance' && method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    if (q.get('refresh')) await perf.poll();
    return send(res, 200, perf.status({ background: !!q.get('bg') }));
  }

  if (resource === 'schedules') {
    try {
      if (!id && method === 'GET') return send(res, 200, scheduler.status());
      if (!id && method === 'POST') return send(res, 200, scheduler.save(await readBody(req)));
      if (id === 'sun' && method === 'GET') return send(res, 200, scheduler.sunInfo(Number(new URL(req.url, 'http://x').searchParams.get('days')) || 7));
      if (id === 'settings' && method === 'PUT') return send(res, 200, scheduler.setSettings(await readBody(req)));
      if (id === 'location-from-device' && method === 'POST') {
        const loc = await scheduler.locationFromDevices();
        if (!loc) return send(res, 404, { error: 'None of your controllers has a location set (WLED Config > Time & Macros)' });
        return send(res, 200, { ...scheduler.setSettings({ lat: loc.lat, lon: loc.lon, place: 'From ' + loc.from }), from: loc.from });
      }
      if (!scheduler.list().some(x => x.id === id)) return send(res, 404, { error: 'schedule not found' });
      if (!sub && method === 'PUT') return send(res, 200, scheduler.save(await readBody(req), id));
      if (!sub && method === 'DELETE') { scheduler.remove(id); return send(res, 200, { ok: true }); }
      if (sub === 'run' && method === 'POST') return send(res, 200, await scheduler.run(id, (await readBody(req)).which));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'mapper') {
    // Camera light mapper: coded patterns over DDP, the browser decodes the camera's view.
    try {
      if (!id && method === 'GET') return send(res, 200, mapper.status());
      if (id === 'start' && method === 'POST') { const b = await readBody(req); if (show.status().running) show.stop(); return send(res, 200, await mapper.start(b)); }
      if (id === 'frame' && method === 'POST') return send(res, 200, mapper.showFrame((await readBody(req)).frame));
      if (id === 'play' && method === 'POST') return send(res, 200, mapper.play(await readBody(req)));
      if (id === 'stop' && method === 'POST') return send(res, 200, mapper.stop());
      if (id === 'apply' && method === 'POST') return send(res, 200, mapper.apply(await readBody(req)));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (resource === 'layout' && (id === 'photo' || id === 'plan')) {
    // Layout backdrops, stored next to config.json: the house photo, and one floor-plan picture per floor
    // (layout/plan/<floor id>) for indoor layouts.
    if (id === 'plan' && !/^[\w-]{1,40}$/.test(sub || '')) return send(res, 400, { error: 'Which floor?' });
    const base = id === 'photo' ? 'house-photo' : 'floor-plan-' + sub;
    const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const existing = () => fs.readdirSync(store.DATA_DIR).find(f => f.replace(/\.(jpg|png|webp)$/, '') === base && /\.(jpg|png|webp)$/.test(f));
    if (method === 'GET') {
      let f; try { f = existing(); } catch { f = null; }
      if (!f) return send(res, 404, { error: id === 'photo' ? 'no photo' : 'no floor plan' });
      const ext = path.extname(f).slice(1);
      res.writeHead(200, { 'Content-Type': ext === 'jpg' ? 'image/jpeg' : 'image/' + ext, 'Cache-Control': 'no-cache' });
      return fs.createReadStream(path.join(store.DATA_DIR, f)).pipe(res);
    }
    if (method === 'POST') {
      const type = String(req.headers['content-type'] || '').split(';')[0];
      if (!PHOTO_TYPES[type]) return send(res, 415, { error: 'Use a JPG, PNG or WebP picture' });
      const chunks = []; let size = 0, tooBig = false;
      for await (const c of req) { size += c.length; if (size > 20e6) { tooBig = true; break; } chunks.push(c); }
      if (tooBig) return send(res, 413, { error: 'Picture is over 20 MB' });
      fs.mkdirSync(store.DATA_DIR, { recursive: true });
      try { const old = existing(); if (old) fs.unlinkSync(path.join(store.DATA_DIR, old)); } catch { /* none */ }
      fs.writeFileSync(path.join(store.DATA_DIR, base + '.' + PHOTO_TYPES[type]), Buffer.concat(chunks));
      return send(res, 200, { ok: true, bytes: size });
    }
    if (method === 'DELETE') {
      try { const old = existing(); if (old) fs.unlinkSync(path.join(store.DATA_DIR, old)); } catch { /* none */ }
      return send(res, 200, { ok: true });
    }
  }

  if (resource === 'layout') {
    if (method === 'GET') return send(res, 200, store.getLayout() || {});
    if (method === 'PUT') {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || !Array.isArray(body.items)) return send(res, 400, { error: 'layout needs an items array' });
      return send(res, 200, store.setLayout({ ...body, savedAt: Date.now() }));
    }
  }

  if (resource === 'bulk' && id === 'state' && method === 'POST') {
    // Quick actions: { ids: [...] | "all", state: {...} }
    const body = await readBody(req);
    const ids = body.ids === 'all' ? store.lights().map(d => d.id) : (body.ids || []).filter(x => store.getDevice(x) && !store.isSound(x));
    return send(res, 200, { results: await applyToDevices(ids, body.state || {}) });
  }

  if (resource === 'groups') {
    if (!id && method === 'GET') return send(res, 200, store.get().groups);
    if (!id && method === 'POST') return send(res, 200, store.upsertGroup(await readBody(req)));
    const group = store.getGroup(id);
    if (!group) return send(res, 404, { error: 'group not found' });
    if (!sub && method === 'PUT') return send(res, 200, store.upsertGroup({ ...(await readBody(req)), id }));
    if (!sub && method === 'DELETE') { store.removeGroup(id); return send(res, 200, { ok: true }); }
    if (sub === 'state' && method === 'POST') {
      return send(res, 200, { results: await applyToDevices(group.members.filter(m => !store.isSound(m)), await readBody(req)) });
    }
    if (sub === 'audio' && method === 'POST') {
      // One master with a mic sends sound data; every other member receives it.
      const { master, enabled = true, port = audio.DEFAULT_PORT } = await readBody(req);
      if (enabled && !group.members.includes(master)) return send(res, 400, { error: 'master must be a group member' });
      await autoBackup(group.members, 'before-audio', `Before changing audio sync for ${group.name}`);
      const out = await Promise.all(group.members.map(async mid => {
        const dev = store.getDevice(mid);
        const role = !enabled ? 'off' : mid === master ? 'send' : 'receive';
        try { await audio.setRole(dev, role, port); return { id: mid, ok: true, role }; }
        catch (e) { return { id: mid, ok: false, role, error: e.message }; }
      }));
      group.audioSync = enabled ? { master, port } : null;
      store.save();
      return send(res, 200, { results: results.named(out) });
    }
    if (sub === 'native-sync' && method === 'POST') {
      // Make one member the leader (sends UDP sync), the rest followers (receive only).
      const { leader, enabled = true } = await readBody(req);
      const out = await Promise.all(group.members.map(async mid => {
        const dev = store.getDevice(mid);
        try {
          const udpn = enabled ? { send: mid === leader, recv: mid !== leader } : { send: false, recv: false };
          await wled.setState(dev.ip, { udpn });
          return { id: mid, ok: true, udpn };
        } catch (e) { return { id: mid, ok: false, error: e.message }; }
      }));
      group.nativeSync = enabled ? { leader } : null;
      store.save();
      return send(res, 200, { results: results.named(out) });
    }
  }

  if (resource === 'scan') {
    if (method === 'GET') return send(res, 200, { ...scanState, subnets: localSubnets() });
    if (method === 'POST') {
      const body = await readBody(req);
      if (body.wait) return send(res, 200, await runScan(body));
      runScan(body);
      return send(res, 202, scanState);
    }
  }

  if (resource === 'live' && method === 'GET') {
    // Server-Sent Events: one stream carries live LED frames for every requested device.
    const ids = (new URL(req.url, 'http://x').searchParams.get('ids') || '').split(',').filter(Boolean);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const unsubs = ids.map(store.getDevice).filter(Boolean).map(dev => live.subscribe(dev, msg => res.write(`data: ${JSON.stringify(msg)}\n\n`)));
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); unsubs.forEach(u => u()); });
    return;
  }

  if (resource === 'suggestions' && id === 'palettes') {
    const url = new URL(req.url, 'http://x');
    const d = url.searchParams.get('date');
    return send(res, 200, holidays.suggest(d ? new Date(d + 'T12:00:00') : new Date()));
  }

  return send(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  try {
    if (!auth.gate(req, res)) return;
    const url = new URL(req.url, 'http://x');
    // Paths are matched by suffix so the app also works behind a prefix (e.g. Home Assistant ingress).
    const m = url.pathname.match(/\/api\/(.*)$/);
    if (m) return await api(req, res, m[1].split('/').filter(Boolean).map(decodeURIComponent));

    let file = url.pathname.replace(/^.*\/(?=[^/]*$)/, '/'); // last path segment only
    const langFile = url.pathname.match(/\/lang\/([\w-]+)\.json$/); // language files: public/lang/ plus your own (lib/langs.js)
    if (langFile) {
      const body = langFile[1] === 'languages' ? langs.languages() : langs.merged(langFile[1]);
      return body ? send(res, 200, body) : send(res, 404, { error: 'not found' });
    }
    if (file === '/' || !path.extname(file)) file = '/index.html';
    const full = path.join(PUBLIC, path.normalize(file));
    if (!full.startsWith(PUBLIC)) return send(res, 403, { error: 'forbidden' });
    fs.readFile(full, (err, buf) => {
      if (err) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

// The panel as a device in Home Assistant (MQTT discovery). See lib/hass.js.
function startHass() {
  return hass.init({
    show, scenes, scheduler, backoff, drive, runScan,
    takeover: () => scenes.interrupted(), // HA changed the lights itself: a scene playlist steps aside
    applyGivingWay: scheduler.applyGivingWay,
    deviceState: id => { const s = perf.latest(id), l = lastState.get(id); return s || (l ? { t: 0, on: l.on !== false, bri: l.bri } : null); },
    stopMapper: () => { if (mapper.status().active) mapper.stop(); },
  });
}

function start(onListening) {
  server.listen(PORT, HOST, () => {
    console.log(`WLED Panel running at http://localhost:${PORT}`);
    console.log(`Open it from your phone at http://<this-computer-ip>:${PORT}`);
    console.log(`Config: ${store.FILE}`);
    scheduler.start({ applyToDevices, show, studio });
    perf.start();
    scenes.startWledSync(); // re-read presets saved on the controllers every 30 minutes
    if (process.env.WLED_PANEL_NO_SCAN === '1') scenes.syncWled().catch(() => {});
    backup.startDaily();
    updater.start();
    pcaudio.restoreLeftover(); // lights left on "receive" by a panel that stopped mid-song get their own setting back
    musicAssistant.init({ show, mapper, beforeChange: ids => autoBackup(ids, 'before-audio', 'Before switching to Music Assistant audio') });
    startHass().catch(e => console.log('[home assistant] ' + e.message));
    if (process.env.WLED_PANEL_NO_SCAN !== '1') runScan().then(s => console.log(`Startup scan found ${s.found} WLED device(s).`));
    if (onListening) onListening(PORT);
  });
  return server;
}

if (require.main === module) start();

module.exports = { server, start, startHass, runScan, applyToDevices, PORT };
