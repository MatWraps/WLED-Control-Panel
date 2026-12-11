// "Create your own": custom LED animations, presets and playlists, plus export/import for sharing.
// Stored in config.json under `studio: { effects, presets, playlists }`.
//   effect   = { id, name, bg:[r,g,b], frames:[{ dur, fade, px:{ "devId:ledIndex":[r,g,b] } }] }
//   preset   = { id, name, opts }   opts = Big show options (source builtin|custom|master, effect, customId, palette, speed, intensity, ...)
//   playlist = { id, name, entries:[{ presetId, dur }], loop, shuffle }
const store = require('./store');
const show = require('./show');

const KINDS = { effects: 'fx', presets: 'pr', playlists: 'pl' };
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const studio = () => store.get().studio;

const rgb = c => (Array.isArray(c) ? c.slice(0, 3).map(x => Math.max(0, Math.min(255, Math.round(Number(x) || 0)))) : [0, 0, 0]);
function cleanEffect(e) {
  const frames = (Array.isArray(e.frames) ? e.frames : []).slice(0, 500).map(f => {
    const px = {};
    for (const [k, v] of Object.entries(f?.px || {})) if (/^[^:]+:\d+$/.test(k)) px[k] = rgb(v);
    return { dur: Math.max(0.05, Math.min(600, Number(f?.dur) || 1)), fade: Math.max(0, Math.min(600, Number(f?.fade) || 0)), px };
  });
  if (!frames.length) frames.push({ dur: 1, fade: 0, px: {} });
  return { name: String(e.name || 'My effect').slice(0, 60), bg: rgb(e.bg), frames };
}
function cleanPreset(p) {
  const o = p.opts && typeof p.opts === 'object' ? { ...p.opts } : {};
  delete o.custom; // drafts are never saved inside a preset
  return { name: String(p.name || 'My preset').slice(0, 60), opts: o };
}
function cleanPlaylist(p) {
  return {
    name: String(p.name || 'My playlist').slice(0, 60), loop: p.loop !== false, shuffle: !!p.shuffle,
    entries: (Array.isArray(p.entries) ? p.entries : []).filter(e => e && e.presetId).map(e => ({ presetId: String(e.presetId), dur: Math.max(2, Math.min(86400, Number(e.dur) || 30)) })),
  };
}
const CLEAN = { effects: cleanEffect, presets: cleanPreset, playlists: cleanPlaylist };

function list(kind) { return studio()[kind]; }
function get(kind, id) { return studio()[kind].find(x => x.id === id); }
function save(kind, body, id) {
  if (!KINDS[kind]) throw new Error('unknown kind');
  const clean = CLEAN[kind](body || {});
  const arr = studio()[kind];
  let item = id && arr.find(x => x.id === id);
  if (item) Object.assign(item, clean, { updatedAt: Date.now() });
  else { item = { id: newId(KINDS[kind]), ...clean, createdAt: Date.now() }; arr.push(item); }
  store.save();
  return item;
}
function remove(kind, id) {
  const s = studio();
  s[kind] = s[kind].filter(x => x.id !== id);
  // Keep references tidy.
  if (kind === 'presets') s.playlists.forEach(pl => { pl.entries = pl.entries.filter(e => e.presetId !== id); });
  store.save();
}

// ---------- sharing ----------
// Export carries every referenced item, and for custom effects the canvas position (u,v) of every painted LED,
// so the importer can re-map the drawing onto a different house layout.
async function exportBundle({ effects = [], presets = [], playlists = [], scenes = [], all = false } = {}) {
  const s = studio();
  // Big show presets and playlists are scenes now; "everything" carries the scenes instead of the old lists.
  const pls = all ? [] : s.playlists.filter(x => playlists.includes(x.id));
  const prIds = new Set([...presets, ...pls.flatMap(p => p.entries.map(e => e.presetId))]);
  const prs = all ? [] : s.presets.filter(p => prIds.has(p.id));
  const scs = all || scenes.length ? require('./scenes').exportable(all ? null : scenes) : [];
  const fxIds = new Set([...effects, ...prs.filter(p => p.opts?.source === 'custom').map(p => p.opts.customId),
    ...scs.filter(x => x.look.kind === 'show' && x.look.opts?.source === 'custom').map(x => x.look.opts.customId)]);
  const fxs = all ? s.effects.slice() : s.effects.filter(e => fxIds.has(e.id));
  let pos = {};
  if (fxs.length) {
    try {
      const targets = await show.layoutLeds({ view: 'front' });
      for (const t of targets) for (const l of t.leds) pos[l.key] = [+l.u.toFixed(4), +l.v.toFixed(4)];
    } catch { pos = {}; } // no layout: export without positions
  }
  const strip = o => { const { createdAt, updatedAt, ...rest } = o; return rest; };
  return {
    type: 'wled-panel-bundle', version: 1, exportedAt: new Date().toISOString(),
    effects: fxs.map(e => {
      const used = {};
      for (const f of e.frames) for (const k of Object.keys(f.px)) if (pos[k]) used[k] = pos[k];
      return { ...strip(e), pos: used };
    }),
    presets: prs.map(strip), playlists: pls.map(strip), scenes: scs,
  };
}

// Nearest-LED re-map for imported drawings whose controllers aren't in this layout.
function remapEffect(e, local) {
  const keys = new Set(local.map(l => l.key));
  const allKnown = e.frames.every(f => Object.keys(f.px).every(k => keys.has(k)));
  if (allKnown || !e.pos || !Object.keys(e.pos).length || !local.length) return { frames: e.frames, remapped: false };
  // Grid bucket the local LEDs for quick nearest lookups.
  const G = 32, grid = new Map();
  for (const l of local) { const gk = Math.min(G - 1, Math.floor(l.u * G)) + ',' + Math.min(G - 1, Math.floor(l.v * G)); if (!grid.has(gk)) grid.set(gk, []); grid.get(gk).push(l); }
  const cache = {};
  const nearest = ([u, v]) => {
    const gx = Math.min(G - 1, Math.floor(u * G)), gy = Math.min(G - 1, Math.floor(v * G));
    let best = null, bd = Infinity;
    for (let r = 0; r < G && (!best || r <= 2); r++) {
      for (let x = gx - r; x <= gx + r; x++) for (let y = gy - r; y <= gy + r; y++) {
        if (Math.max(Math.abs(x - gx), Math.abs(y - gy)) !== r) continue;
        for (const l of grid.get(x + ',' + y) || []) { const d = (l.u - u) ** 2 + (l.v - v) ** 2; if (d < bd) { bd = d; best = l; } }
      }
      if (best && r >= 1) break;
    }
    return best?.key;
  };
  const frames = e.frames.map(f => {
    const px = {};
    for (const [k, c] of Object.entries(f.px)) {
      const p = e.pos[k];
      const nk = keys.has(k) ? k : p ? (cache[k] ||= nearest(p)) : null;
      if (nk) px[nk] = c;
    }
    return { ...f, px };
  });
  return { frames, remapped: true };
}

async function importBundle(bundle) {
  if (!bundle || bundle.type !== 'wled-panel-bundle') throw new Error('That file is not a WLED Panel export');
  const s = studio();
  let local = [];
  if ((bundle.effects || []).length) { try { local = (await show.layoutLeds({ view: 'front' })).flatMap(t => t.leds); } catch { local = []; } }
  const fxMap = {}, prMap = {}, out = { effects: [], presets: [], playlists: [], scenes: [], remapped: 0 };
  for (const e of bundle.effects || []) {
    const c = cleanEffect(e);
    const r = remapEffect({ ...c, pos: e.pos }, local);
    if (r.remapped) out.remapped++;
    const item = { id: newId('fx'), ...c, frames: r.frames, createdAt: Date.now(), imported: true };
    s.effects.push(item); fxMap[e.id] = item.id; out.effects.push(item);
  }
  for (const p of bundle.presets || []) {
    const c = cleanPreset(p);
    if (c.opts.source === 'custom') c.opts.customId = fxMap[c.opts.customId] || c.opts.customId;
    const item = { id: newId('pr'), ...c, createdAt: Date.now(), imported: true };
    s.presets.push(item); prMap[p.id] = item.id; out.presets.push(item);
  }
  for (const pl of bundle.playlists || []) {
    const c = cleanPlaylist(pl);
    c.entries = c.entries.map(e => ({ ...e, presetId: prMap[e.presetId] || e.presetId }));
    const item = { id: newId('pl'), ...c, createdAt: Date.now(), imported: true };
    s.playlists.push(item); out.playlists.push(item);
  }
  store.save();
  // Old-style presets and playlists in the file turn into scenes here too (the scenes module moves them over).
  out.scenes = require('./scenes').importScenes(bundle.scenes || [], fxMap);
  const before = new Set((store.get().scenes || []).map(x => x.id));
  require('./scenes').migrate();
  out.scenes.push(...store.get().scenes.filter(x => !before.has(x.id)));
  return out;
}

module.exports = { KINDS, list, get, save, remove, exportBundle, importBundle, remapEffect, cleanEffect };
