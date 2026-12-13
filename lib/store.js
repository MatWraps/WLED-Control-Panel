// Tiny JSON-file store for devices and groups.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.WLED_PANEL_DATA || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'config.json');

let data = { devices: [], groups: [], layout: null };

function load() {
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    data = { devices: [], groups: [] };
  }
  data.devices ||= [];
  data.groups ||= [];
  data.studio ||= {};
  data.studio.effects ||= [];
  data.studio.presets ||= [];
  data.studio.playlists ||= [];
  data.schedules ||= [];
  data.settings ||= {};
  return data;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE);
}

function get() { return data; }

// Devices are keyed by MAC when known (stable across DHCP changes), else by IP.
function upsertDevice(dev) {
  const key = dev.mac || dev.ip;
  let existing = data.devices.find(d => (d.mac && d.mac === dev.mac) || d.ip === dev.ip);
  if (existing) {
    Object.assign(existing, dev, { name: existing.customName ? existing.name : dev.name || existing.name });
  } else {
    existing = { id: key.replace(/[^a-zA-Z0-9]/g, ''), addedAt: Date.now(), ...dev };
    data.devices.push(existing);
  }
  save();
  return existing;
}

function removeDevice(id) {
  data.devices = data.devices.filter(d => d.id !== id);
  data.groups.forEach(g => { g.members = g.members.filter(m => m !== id); });
  save();
}

function getDevice(id) { return data.devices.find(d => d.id === id); }

// A "sound source" is a WLED controller with a microphone and no lights of its own: it only sends sound to the
// others (issue #20). It is left out of everything that drives lights: All lights, groups, scenes, schedules, shows.
function isSound(devOrId) {
  const d = typeof devOrId === 'string' ? getDevice(devOrId) : devOrId;
  return !!d && d.role === 'sound';
}
/** Every controller that has lights (everything except sound sources). */
function lights() { return data.devices.filter(d => d.role !== 'sound'); }

function upsertGroup(group) {
  if (!group.id) group.id = 'g' + Date.now().toString(36);
  const idx = data.groups.findIndex(g => g.id === group.id);
  if (idx >= 0) data.groups[idx] = { ...data.groups[idx], ...group };
  else data.groups.push({ name: 'New group', members: [], ...group });
  save();
  return data.groups.find(g => g.id === group.id);
}

function removeGroup(id) {
  data.groups = data.groups.filter(g => g.id !== id);
  save();
}

function getGroup(id) { return data.groups.find(g => g.id === id); }

function getLayout() { return data.layout || null; }
function setLayout(layout) { data.layout = layout; save(); return data.layout; }

module.exports = { DATA_DIR, load, save, get, upsertDevice, removeDevice, getDevice, isSound, lights, upsertGroup, removeGroup, getGroup, getLayout, setLayout, FILE };
