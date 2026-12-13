// Home Assistant bridge: the panel shows up in Home Assistant as one device with entities, over MQTT discovery.
// That way HA automations, dashboards and voice assistants ("Hey Google, activate Candy cane") can start the panel's
// looks without any custom integration.
//
// Route: MQTT discovery. In the Home Assistant add-on the broker login comes from the Supervisor (Mosquitto add-on,
// `services: mqtt:want` in ha-addon/config.yaml), so it works with no setup. On a desktop/Docker install the broker
// is typed in on the panel's Home Assistant page (or MQTT_URL=mqtt://user:pass@host:1883).
//
// What HA gets (device "WLED Panel"):
//   scene.*         one per saved scene (lib/scenes.js), plus any other source added with addSource
//   select Scene    the same looks in one dropdown; "None" stops the show
//   select Theme    the holiday / season / occasion themes, applied to every controller
//   light.*         one per panel group + "All lights": on/off, brightness, color, and themes as effects
//   switch.*        one per schedule (turn a schedule off while you're away), plus "Give way to other apps"
//   button.*        Stop show, Find controllers
//   sensor.*        Now playing, Driving (native / streamed / mixed), Controllers online
//   binary_sensor   Giving way (another app such as xLights is streaming)
//
// Looks come from "sources". Each one lists items and knows how to run one, so a future feature (e.g. Scenes) only
// needs: hass.addSource(key, { label, icon, list: () => [{ id, name }], run: id => ..., active: () => id|null })
const crypto = require('crypto');
const store = require('./store');
const themes = require('./themes');
const { MqttClient, parseUrl, matches } = require('./mqtt');

const STATE_EVERY = 15000;
const H = {
  deps: null, client: null, conn: null, status: 'off', error: null, source: null,
  sources: new Map(), published: new Map(), // discovery topic -> JSON last sent
  states: new Map(), // state topic -> payload last sent
  current: null, // { key, id, label, opts } last look started from HA or the panel's API
  theme: null, // label of the last theme applied from HA
  lightOverride: new Map(), // light key -> { at, on, bri, rgb, effect } (what we just told it, until a poll is newer)
  timer: null, connectedAt: null, commands: 0,
};

// ---------- settings ----------
function cfg() {
  const s = store.get().settings;
  s.homeAssistant ||= {};
  const c = s.homeAssistant;
  if (!c.nodeId) { c.nodeId = crypto.randomBytes(3).toString('hex'); store.save(); }
  return c;
}
const nodeId = () => 'wled_panel_' + cfg().nodeId;
const base = () => 'wledpanel/' + cfg().nodeId;
const prefix = () => (cfg().prefix || 'homeassistant').replace(/\/+$/, '');
const inAddon = () => !!process.env.SUPERVISOR_TOKEN;

/** Broker to use: env MQTT_URL, then what was typed in, then the Supervisor's Mosquitto (add-on). */
async function brokerFor(c) {
  if (process.env.MQTT_URL) return { ...parseUrl(process.env.MQTT_URL), from: 'MQTT_URL' };
  if (c.host) return { host: c.host, port: Number(c.port) || (c.tls ? 8883 : 1883), tls: !!c.tls, username: c.username || '', password: c.password || '', from: 'manual' };
  if (inAddon()) {
    const r = await fetch('http://supervisor/services/mqtt', { headers: { Authorization: 'Bearer ' + process.env.SUPERVISOR_TOKEN }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(r.status === 400 || r.status === 404 ? 'No MQTT broker in Home Assistant yet: install the Mosquitto broker add-on' : 'Home Assistant answered ' + r.status + ' for the MQTT login');
    const d = (await r.json()).data || {};
    return { host: d.host, port: Number(d.port) || 1883, tls: !!d.ssl, username: d.username || '', password: d.password || '', from: 'supervisor' };
  }
  return null;
}
// On by default in the add-on (it can ask the Supervisor for the broker); elsewhere once a broker is entered.
const wanted = c => (c.enabled !== undefined ? !!c.enabled : (inAddon() || !!process.env.MQTT_URL || !!c.host));

// ---------- sources of looks ----------
function addSource(key, src) { H.sources.set(key, { order: 50, icon: 'mdi:palette', ...src }); if (H.client?.connected) sync(); }
function removeSource(key) { H.sources.delete(key); if (H.client?.connected) sync(); }

const clean = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'x';
/** Every runnable look: [{ key, id, name, label, icon }], label unique (used by the Scene select). */
function looks() {
  const out = [];
  for (const [key, src] of [...H.sources].sort((a, b) => a[1].order - b[1].order)) {
    let items = [];
    try { items = src.list() || []; } catch { /* source broken: skip it */ }
    for (const it of items) out.push({ key, id: String(it.id), name: String(it.name || it.id), kind: src.label, icon: it.icon || src.icon });
  }
  const seen = new Map();
  for (const l of out) seen.set(l.name.toLowerCase(), (seen.get(l.name.toLowerCase()) || 0) + 1);
  for (const l of out) l.label = seen.get(l.name.toLowerCase()) > 1 ? `${l.name} (${l.kind})` : l.name;
  return out;
}
async function runLook(key, id) {
  const src = H.sources.get(key);
  if (!src) throw new Error('unknown kind ' + key);
  const l = looks().find(x => x.key === key && x.id === String(id));
  if (!l) throw new Error('not found');
  await src.run(l.id);
  H.current = { key, id: l.id, label: l.label, opts: JSON.stringify(H.deps.show.status().opts || null) };
  pushStates();
  return l;
}

// ---------- themes ----------
const THEME_LIST = () => themes.THEMES.filter(t => !t.team);
const CAT_NAME = Object.fromEntries(themes.CATS.map(c => [c.id, c.name]));
const themeLabel = t => `${CAT_NAME[t.cat] || t.cat}: ${t.name}`;
function findTheme(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return themes.THEMES.find(t => t.id === s) || themes.THEMES.find(t => themeLabel(t).toLowerCase() === s) || themes.THEMES.find(t => t.name.toLowerCase() === s) || null;
}
/** Same as the Themes tab: the theme's first look (or a named one) on every segment, natively on each controller. */
async function applyTheme(t, ids, lookId) {
  H.deps.takeover?.();
  const look = themes.LOOKS[lookId] || themes.LOOKS[t.looks[0]] || themes.LOOKS.solid;
  const { show, applyGivingWay } = H.deps;
  const sh = show.status();
  const busy = sh.running && (sh.native.some(n => ids.includes(n.id)) || sh.targets.some(x => ids.includes(x.id)));
  if (busy) show.stop(); // a running show would paint over the theme
  if (busy && H.current) H.current = null;
  await applyGivingWay(ids, { on: true, seg: { col: t.colors.slice(0, 3), fxName: look.fx, palName: look.pal || 'Colors Only', sx: look.sx, ix: look.ix } });
  return look;
}

// ---------- lights: groups + all ----------
function lights() {
  const st = store.get();
  return [{ key: 'all', name: 'All lights', ids: store.lights().map(d => d.id) }]
    .concat(st.groups.map(g => ({ key: 'g_' + clean(g.id), gid: g.id, name: g.name, ids: (g.members || []).filter(m => st.devices.some(d => d.id === m) && !store.isSound(m)) })));
}
function lightState(L) {
  const ov = H.lightOverride.get(L.key);
  let on = false, bri = 0, newest = 0;
  for (const id of L.ids) {
    const s = H.deps.deviceState(id);
    if (!s) continue;
    newest = Math.max(newest, s.t || 0);
    if (s.on) { on = true; bri = Math.max(bri, s.bri ?? 255); }
  }
  const out = { state: on ? 'ON' : 'OFF', brightness: bri || (ov?.bri ?? 255), color_mode: 'rgb' };
  if (ov && ov.at > newest) { if (ov.on != null) out.state = ov.on ? 'ON' : 'OFF'; if (ov.bri != null) out.brightness = ov.bri; }
  if (ov?.rgb) out.color = { r: ov.rgb[0], g: ov.rgb[1], b: ov.rgb[2] };
  if (ov?.effect) out.effect = ov.effect;
  return out;
}
async function commandLight(L, msg) {
  const { applyGivingWay } = H.deps;
  if (msg.state !== 'OFF' && (msg.effect || msg.color)) H.deps.takeover?.(); // a scene playlist would paint over it
  const prev = H.lightOverride.get(L.key) || {};
  const ov = { ...prev, at: Date.now() };
  if (msg.state === 'OFF') { ov.on = false; H.lightOverride.set(L.key, ov); await applyGivingWay(L.ids, { on: false }); return; }
  const st = { on: true };
  ov.on = true;
  if (msg.brightness != null) { st.bri = ov.bri = Math.max(1, Math.min(255, Math.round(Number(msg.brightness)))); }
  if (msg.effect) {
    const t = findTheme(msg.effect);
    if (t) { if (st.bri) await applyGivingWay(L.ids, { bri: st.bri }); await applyTheme(t, L.ids); ov.effect = themeLabel(t); ov.rgb = t.colors[0]; H.lightOverride.set(L.key, ov); return; }
  }
  if (msg.color && ['r', 'g', 'b'].every(k => msg.color[k] != null)) {
    ov.rgb = ['r', 'g', 'b'].map(k => Math.max(0, Math.min(255, Math.round(Number(msg.color[k])))));
    ov.effect = null;
    st.seg = { col: [ov.rgb], fx: 0 };
    const sh = H.deps.show.status();
    if (sh.running && (sh.native.some(n => L.ids.includes(n.id)) || sh.targets.some(x => L.ids.includes(x.id)))) H.deps.show.stop();
  }
  H.lightOverride.set(L.key, ov);
  await applyGivingWay(L.ids, st);
}

// ---------- entity definitions ----------
function device() {
  return { identifiers: [nodeId()], name: 'WLED Panel', manufacturer: 'WLED Control Panel', model: inAddon() ? 'Home Assistant add-on' : 'Panel app', sw_version: require('../package.json').version, configuration_url: cfg().url || undefined };
}
function scheduleList() { return store.get().schedules || []; }

/** Map of discovery topic -> config object for everything we expose right now. */
function entities() {
  const b = base(), dev = device(), avail = { availability_topic: b + '/status' };
  const E = {};
  // default_entity_id only names the entity when HA first sees it; renaming a preset later keeps the entity id.
  const add = (component, oid, conf, eid = oid) => { E[`${prefix()}/${component}/${nodeId()}/${oid}/config`] = { ...conf, unique_id: `${nodeId()}_${oid}`, default_entity_id: `${component}.wled_panel_${clean(eid)}`, device: dev, ...avail }; };
  const L = looks();
  for (const l of L) add('scene', `${l.key}_${clean(l.id)}`, { name: l.label, icon: l.icon, command_topic: `${b}/run/${l.key}/${l.id}`, payload_on: 'ON' }, l.label);
  add('select', 'scene', { name: 'Scene', icon: 'mdi:play-box-multiple', command_topic: b + '/scene/set', state_topic: b + '/scene/state', options: ['None', ...L.map(l => l.label)] });
  add('select', 'theme', { name: 'Theme', icon: 'mdi:palette-swatch', command_topic: b + '/theme/set', state_topic: b + '/theme/state', options: ['None', ...THEME_LIST().map(themeLabel)] });
  for (const li of lights()) {
    add('light', 'light_' + li.key, {
      name: li.name, icon: 'mdi:led-strip-variant', schema: 'json', command_topic: `${b}/light/${li.key}/set`, state_topic: `${b}/light/${li.key}/state`,
      brightness: true, supported_color_modes: ['rgb'], effect: true, effect_list: THEME_LIST().map(themeLabel),
    }, li.name);
  }
  for (const s of scheduleList()) add('switch', 'schedule_' + clean(s.id), { name: `Schedule ${s.name}`, icon: 'mdi:calendar-clock', command_topic: `${b}/schedule/${s.id}/set`, state_topic: `${b}/schedule/${s.id}/state`, entity_category: 'config' }, 'schedule ' + s.name);
  add('switch', 'give_way', { name: 'Give way to other apps', icon: 'mdi:hand-back-left', command_topic: b + '/giveway/set', state_topic: b + '/giveway/state', entity_category: 'config' });
  add('button', 'stop_show', { name: 'Stop show', icon: 'mdi:stop', command_topic: b + '/stop', payload_press: 'PRESS' });
  add('button', 'scan', { name: 'Find controllers', icon: 'mdi:magnify', command_topic: b + '/scan', payload_press: 'PRESS', entity_category: 'config' });
  add('sensor', 'now_playing', { name: 'Now playing', icon: 'mdi:play-circle', state_topic: b + '/now/state', json_attributes_topic: b + '/now/attr' });
  add('sensor', 'driving', { name: 'Driving', icon: 'mdi:access-point-network', state_topic: b + '/drive/state', json_attributes_topic: b + '/drive/attr', device_class: 'enum', options: ['Idle', 'Native', 'Streamed', 'Mixed'] });
  add('sensor', 'online', { name: 'Controllers online', icon: 'mdi:lan-connect', state_topic: b + '/online/state', json_attributes_topic: b + '/online/attr', state_class: 'measurement', entity_category: 'diagnostic' });
  add('binary_sensor', 'giving_way', { name: 'Giving way', icon: 'mdi:movie-open-play', state_topic: b + '/giving/state', json_attributes_topic: b + '/giving/attr', payload_on: 'ON', payload_off: 'OFF', entity_category: 'diagnostic' });
  return E;
}

// ---------- state ----------
function sceneState() {
  const act = activeLook();
  if (act) return act.label;
  const sh = H.deps.show.status();
  if (!sh.running) { H.current = null; return 'None'; }
  const L = looks();
  if (sh.playlist) { const l = L.find(x => x.key === 'playlist' && x.id === sh.playlist.id); if (l) return l.label; }
  if (H.current && H.current.key !== 'playlist' && H.current.opts === JSON.stringify(sh.opts || null)) return H.current.label;
  return null; // something not started as a scene: leave the select as it was
}
/** The look a source says is on right now (e.g. the active scene, which may not be a Big show at all). */
function activeLook() {
  for (const [key, src] of H.sources) {
    let id = null;
    try { id = src.active?.(); } catch { /* ignore */ }
    if (id) { const l = looks().find(x => x.key === key && x.id === String(id)); if (l) return l; }
  }
  return null;
}
function statePayloads() {
  const b = base(), d = H.deps, out = {};
  const sc = sceneState();
  if (sc != null) out[b + '/scene/state'] = sc;
  out[b + '/theme/state'] = H.theme || 'None';
  for (const li of lights()) out[`${b}/light/${li.key}/state`] = JSON.stringify(lightState(li));
  for (const s of scheduleList()) out[`${b}/schedule/${s.id}/state`] = s.enabled ? 'ON' : 'OFF';
  const dr = d.drive.status();
  out[b + '/giveway/state'] = dr.giveWay ? 'ON' : 'OFF';
  const sh = d.show.status();
  const act = activeLook();
  const now = act ? act.label : sh.running ? (sh.playlist ? `${sh.playlist.name}: ${sh.playlist.current?.name || ''}`.replace(/: $/, '') : (H.current && sc ? H.current.label : (dr.show?.by || 'Big show'))) : 'Nothing';
  out[b + '/now/state'] = now.slice(0, 250);
  out[b + '/now/attr'] = JSON.stringify({ running: !!sh.running, runs_on: sh.run || null, effect: sh.opts?.effect || null, playlist: sh.playlist?.name || null, theme: H.theme, last_error: H.error || null });
  const S = dr.summary;
  out[b + '/drive/state'] = S.streamed && S.native ? 'Mixed' : S.streamed ? 'Streamed' : sh.running ? 'Native' : 'Idle';
  const names = Object.fromEntries(store.get().devices.map(x => [x.id, x.name]));
  out[b + '/drive/attr'] = JSON.stringify({ network_load: S.load, bytes_per_sec: S.bytesPerSec, controllers: Object.fromEntries(Object.entries(dr.devices).map(([id, v]) => [names[id] || id, v.by ? `${v.mode} (${v.by})` : v.mode])) });
  const devs = store.get().devices;
  out[b + '/online/state'] = String(devs.filter(x => x.online !== false && dr.devices[x.id]?.mode !== 'offline').length);
  out[b + '/online/attr'] = JSON.stringify({ total: devs.length, offline: devs.filter(x => dr.devices[x.id]?.mode === 'offline').map(x => x.name) });
  const held = d.backoff.heldIds().filter(id => names[id]);
  out[b + '/giving/state'] = held.length ? 'ON' : 'OFF';
  out[b + '/giving/attr'] = JSON.stringify({ controllers: held.map(id => names[id]) });
  return out;
}
function pushStates(force = false) {
  if (!H.client?.connected) return;
  let p;
  try { p = statePayloads(); } catch (e) { H.error = e.message; return; }
  for (const [t, v] of Object.entries(p)) {
    if (!force && H.states.get(t) === v) continue;
    H.states.set(t, v);
    H.client.publish(t, v, { retain: true });
  }
}

/** Publish discovery for what exists now; clear entities that went away (a deleted group, preset...). */
function sync(force = false) {
  if (!H.client?.connected) return;
  const E = entities();
  for (const [topic, conf] of Object.entries(E)) {
    const j = JSON.stringify(conf);
    if (!force && H.published.get(topic) === j) continue;
    H.published.set(topic, j);
    H.client.publish(topic, j, { retain: true });
  }
  for (const topic of [...H.published.keys()]) if (!E[topic]) { H.published.delete(topic); H.client.publish(topic, '', { retain: true }); }
  pushStates(force);
}

// ---------- incoming commands ----------
async function onMessage(topic, payload, m) {
  const b = base(), text = payload.toString('utf8').trim();
  // Retained discovery configs for this panel that we no longer have (e.g. left from before a restart): remove them.
  if (matches(`${prefix()}/+/${nodeId()}/+/config`, topic)) {
    if (text && m.retain && !entities()[topic]) H.client.publish(topic, '', { retain: true });
    else if (text && entities()[topic]) H.published.set(topic, H.published.get(topic) || text);
    return;
  }
  if (topic === prefix() + '/status') { if (text === 'online') setTimeout(() => sync(true), 1000 + Math.random() * 2000); return; }
  if (!topic.startsWith(b + '/')) return;
  if (m.retain) return; // never act on an old retained command
  const rest = topic.slice(b.length + 1).split('/');
  H.commands++;
  const d = H.deps;
  try {
    if (rest[0] === 'run' && rest.length >= 3) await runLook(rest[1], rest.slice(2).join('/'));
    else if (rest[0] === 'scene' && rest[1] === 'set') {
      if (text === 'None') { d.show.stop(); d.takeover?.(); H.current = null; }
      else { const l = looks().find(x => x.label === text || x.name === text); if (!l) throw new Error('no scene ' + text); await runLook(l.key, l.id); }
    } else if (rest[0] === 'theme' && rest[1] === 'set') {
      if (text === 'None') H.theme = null;
      else {
        const t = findTheme(text); if (!t) throw new Error('no theme ' + text);
        await applyTheme(t, store.lights().map(x => x.id));
        H.theme = t.team ? H.theme : themeLabel(t);
        H.lightOverride.set('all', { ...(H.lightOverride.get('all') || {}), at: Date.now(), on: true, effect: themeLabel(t), rgb: t.colors[0] });
      }
    } else if (rest[0] === 'light' && rest[2] === 'set') {
      const L = lights().find(x => x.key === rest[1]); if (!L) throw new Error('no light ' + rest[1]);
      let msg; try { msg = JSON.parse(text); } catch { msg = { state: text.toUpperCase() }; }
      await commandLight(L, msg);
    } else if (rest[0] === 'schedule' && rest[2] === 'set') {
      const s = scheduleList().find(x => x.id === rest[1]); if (!s) throw new Error('no schedule');
      d.scheduler.save({ ...s, enabled: text === 'ON' }, s.id);
    } else if (rest[0] === 'giveway' && rest[1] === 'set') d.backoff.setEnabled(text === 'ON');
    else if (rest[0] === 'stop') { d.show.stop(); d.takeover?.(); H.current = null; }
    else if (rest[0] === 'scan') d.runScan();
    H.error = null;
  } catch (e) { H.error = `${rest.join('/')}: ${e.message}`; console.log('[home assistant] ' + H.error); }
  pushStates();
}

// ---------- connection ----------
async function connect() {
  disconnect();
  const c = cfg();
  if (!wanted(c)) { H.status = 'off'; H.error = null; return status(); }
  H.status = 'connecting'; H.error = null;
  let br;
  try { br = await brokerFor(c); } catch (e) { H.status = 'error'; H.error = e.message; return status(); }
  if (!br || !br.host) { H.status = 'error'; H.error = 'No MQTT broker set'; return status(); }
  H.source = br.from; H.conn = { host: br.host, port: br.port, tls: br.tls, username: br.username };
  const b = base();
  const client = new MqttClient({ ...br, clientId: nodeId() + '_' + crypto.randomBytes(2).toString('hex'), will: { topic: b + '/status', payload: 'offline', retain: true } });
  H.client = client;
  client.on('connect', () => {
    H.status = 'connected'; H.connectedAt = Date.now(); H.published.clear(); H.states.clear();
    client.publish(b + '/status', 'online', { retain: true });
    sync(true);
    console.log(`[home assistant] connected to MQTT ${br.host}:${br.port}, ${H.published.size} entities`);
  });
  client.on('close', () => { if (H.client === client) H.status = 'connecting'; });
  client.on('message', (t, p, m) => onMessage(t, p, m).catch(() => {}));
  client.subscribe(b + '/#');
  client.subscribe(prefix() + '/status');
  client.subscribe(`${prefix()}/+/${nodeId()}/+/config`);
  clearInterval(H.timer);
  H.timer = setInterval(() => { if (client.connected) sync(); else if (client.lastError) H.error = client.lastError; }, STATE_EVERY);
  return status();
}
function disconnect() {
  clearInterval(H.timer); H.timer = null;
  if (H.client) { const b = base(); H.client.end({ topic: b + '/status', payload: 'offline', retain: true }); H.client = null; }
  H.status = 'off'; H.connectedAt = null;
}

function status() {
  const c = cfg();
  const err = H.client && !H.client.connected ? (H.client.lastError || H.error) : H.error;
  return {
    enabled: wanted(c), status: H.client?.connected ? 'connected' : H.status, error: err || null,
    addon: inAddon(), fromEnv: !!process.env.MQTT_URL, source: H.source,
    broker: { host: c.host || '', port: c.port || '', tls: !!c.tls, username: c.username || '', hasPassword: !!c.password, prefix: prefix() },
    using: H.conn, topic: base(), nodeId: nodeId(),
    entities: H.client?.connected ? H.published.size : Object.keys(entities()).length,
    looks: looks().map(l => ({ kind: l.kind, name: l.label })), commands: H.commands, connectedAt: H.connectedAt,
  };
}

/** b: { enabled, host, port, tls, username, password (empty = keep), prefix } */
function setSettings(b = {}) {
  const c = cfg();
  if (b.enabled !== undefined) c.enabled = !!b.enabled;
  if (b.host !== undefined) c.host = String(b.host || '').trim().replace(/^mqtts?:\/\//, '').replace(/\/.*$/, '');
  if (b.port !== undefined) { const p = b.port === '' || b.port == null ? null : Number(b.port); if (p != null && !(p > 0 && p < 65536)) throw new Error('Bad port'); c.port = p; }
  if (b.tls !== undefined) c.tls = !!b.tls;
  if (b.username !== undefined) c.username = String(b.username || '');
  if (b.password) c.password = String(b.password);
  if (b.clearPassword) c.password = '';
  if (b.prefix !== undefined) c.prefix = String(b.prefix || '').trim() || undefined;
  store.save();
  return connect();
}

/** deps: { show, scenes, scheduler, backoff, drive, applyGivingWay, deviceState(id), runScan, stopMapper, takeover } */
function init(deps) {
  H.deps = deps;
  // Every saved scene (lib/scenes.js): theme looks, Big shows, "what's on now", WLED presets, playlists, off.
  const ICON = { look: 'mdi:palette', show: 'mdi:play-box', snapshot: 'mdi:camera', wledPreset: 'mdi:content-save', playlist: 'mdi:playlist-play', off: 'mdi:power' };
  addSource('scene', {
    label: 'Scene', order: 10, icon: 'mdi:palette',
    list: () => deps.scenes.list().map(sc => ({ id: sc.id, name: sc.name, icon: ICON[sc.look?.kind] })),
    run: async id => { deps.stopMapper?.(); await deps.scenes.activate(id); },
    active: () => deps.scenes.all().active?.id || null,
  });
  return connect();
}

module.exports = { init, connect, disconnect, status, setSettings, addSource, removeSource, looks, runLook, findTheme, themeLabel, sync, _H: H };
