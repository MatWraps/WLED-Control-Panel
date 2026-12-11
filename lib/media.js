// Picture & GIF library for matrix panels.
// Every item is stored as a GIF in <data>/media/<id>.gif (no bigger than MAX_SIDE on its long side), with its details
// in config.json "media". Pictures come from uploads (the browser turns PNG/JPG/WebP/GIF into a GIF first), from the
// picture packs that ship with the panel (media/ in the app folder), from the online catalog (the same folder on
// GitHub, so new packs show up without updating the app), from a link, or from a shared pack file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const GIF = require('../public/gif.js');

const MAX_SIDE = 128;           // long side kept in the library; matrices are rarely bigger
const MAX_FRAMES = 300;
const MAX_BYTES = 6e6;
const BUNDLED = path.join(__dirname, '..', 'media');
const DEFAULT_CATALOG = 'https://raw.githubusercontent.com/MatWraps/wled-control-panel/main/media/index.json';

const dir = () => path.join(store.DATA_DIR, 'media');
const items = () => (store.get().media ||= []);
const fileOf = id => path.join(dir(), `${id}.gif`);
const cleanName = n => String(n || 'Picture').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Picture';

// Decoded frames, cached (decoding a big GIF on every play would be wasteful).
const cache = new Map();
function frames(id) {
  const hit = cache.get(id);
  if (hit) return hit;
  const g = GIF.decode(fs.readFileSync(fileOf(id)));
  const out = { w: g.w, h: g.h, frames: g.frames };
  cache.set(id, out);
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  return out;
}

/** Make sure a GIF is a sensible size: shrink it, drop frames past the limit. Returns GIF bytes + details. */
function normalise(bytes) {
  const g = GIF.decode(bytes);
  let { w, h } = g;
  let fr = g.frames.slice(0, MAX_FRAMES);
  const big = Math.max(w, h) > MAX_SIDE;
  if (big) {
    const k = MAX_SIDE / Math.max(w, h), nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
    fr = fr.map(f => ({ rgb: GIF.resample({ w, h, data: f.rgba, ch: 4 }, nw, nh, 'stretch'), ms: f.ms }));
    w = nw; h = nh;
  }
  let out = big || fr.length < g.frames.length ? GIF.encode(w, h, fr.map(f => ({ rgb: f.rgb || rgbOf(f.rgba), ms: f.ms }))) : new Uint8Array(bytes);
  // Still too big (very long animation): keep every other frame until it fits.
  while (out.length > MAX_BYTES && fr.length > 2) {
    fr = fr.filter((_, i) => i % 2 === 0).map(f => ({ ...f, ms: f.ms * 2 }));
    out = GIF.encode(w, h, fr.map(f => ({ rgb: f.rgb || rgbOf(f.rgba), ms: f.ms })));
  }
  const total = fr.reduce((a, f) => a + f.ms, 0);
  return { bytes: Buffer.from(out), w, h, count: fr.length, ms: total };
}
function rgbOf(rgba) { const n = rgba.length / 4, o = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { const a = rgba[i * 4 + 3] / 255; o[i * 3] = rgba[i * 4] * a; o[i * 3 + 1] = rgba[i * 4 + 1] * a; o[i * 3 + 2] = rgba[i * 4 + 2] * a; } return o; }

/** Add a GIF to the library. */
function add(bytes, { name, source = 'upload', pack = null, ref = null } = {}) {
  if (!bytes || bytes.length < 14) throw new Error('That file is empty');
  if (ref) { const have = items().find(m => m.ref === ref); if (have) return have; } // a pack picture added twice
  let n;
  try { n = normalise(bytes); } catch (e) { throw new Error(`Couldn't read that picture (${e.message})`); }
  fs.mkdirSync(dir(), { recursive: true });
  const id = 'm' + crypto.randomBytes(5).toString('hex');
  fs.writeFileSync(fileOf(id), n.bytes);
  const item = { id, name: cleanName(name), w: n.w, h: n.h, frames: n.count, ms: n.ms, bytes: n.bytes.length, source, pack, ref, addedAt: Date.now() };
  items().push(item);
  store.save();
  return item;
}

function list() { return items().filter(m => fs.existsSync(fileOf(m.id))); }
function get(id) { return items().find(m => m.id === id) || null; }
function gifBytes(id) { if (!get(id)) throw new Error('Picture not found'); return fs.readFileSync(fileOf(id)); }
function rename(id, name) { const m = get(id); if (!m) throw new Error('Picture not found'); m.name = cleanName(name); store.save(); return m; }
function remove(id) {
  const all = items(), i = all.findIndex(m => m.id === id);
  if (i < 0) return false;
  all.splice(i, 1); store.save(); cache.delete(id);
  try { fs.unlinkSync(fileOf(id)); } catch { /* gone */ }
  return true;
}

/** Frames fitted to a matrix: [{ rgb: Uint8Array(w*h*3), ms }]. */
function fitted(id, w, h, fit = 'fill') {
  const g = frames(id);
  return g.frames.map(f => ({ rgb: GIF.resample({ w: g.w, h: g.h, data: f.rgba, ch: 4 }, w, h, fit), ms: f.ms }));
}

// ---------- packs ----------
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function bundledIndex() { return readJson(path.join(BUNDLED, 'index.json')) || { packs: [] }; }
function catalogUrl() { return store.get().settings?.mediaCatalog || DEFAULT_CATALOG; }

let online = { at: 0, data: null, error: null };
async function fetchOnline(force = false) {
  if (!force && online.data && Date.now() - online.at < 30 * 60e3) return online;
  try {
    const r = await fetch(catalogUrl(), { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(r.status === 404 ? 'the online catalog isn\'t available (yet)' : `HTTP ${r.status}`);
    const data = await r.json();
    if (!Array.isArray(data?.packs)) throw new Error('not a picture catalog');
    online = { at: Date.now(), data, error: null };
  } catch (e) { online = { at: Date.now(), data: null, error: e.cause?.code === 'ENOTFOUND' ? 'no internet connection' : e.message }; }
  return online;
}

/** Bundled packs + whatever the online catalog adds. Each item says whether it is already in the library. */
async function catalog({ refresh = false } = {}) {
  const local = bundledIndex();
  const on = await fetchOnline(refresh);
  const have = new Set(items().map(m => m.ref).filter(Boolean));
  const packs = new Map();
  const base = new URL('.', catalogUrl()).href;
  for (const [src, idx] of [['bundled', local], ['online', on.data]]) {
    for (const p of idx?.packs || []) {
      const cur = packs.get(p.id) || { id: p.id, name: p.name, desc: p.desc || '', author: p.author || '', license: p.license || '', items: [] };
      for (const it of p.items || []) {
        const ref = `${p.id}/${it.file}`;
        if (cur.items.some(x => x.ref === ref)) continue;
        cur.items.push({ ref, name: it.name, w: it.w, h: it.h, frames: it.frames, source: src, url: src === 'online' ? new URL(it.file, new URL(p.id + '/', base)).href : null, added: have.has(ref) });
      }
      if (src === 'online' && !packs.has(p.id)) cur.isNew = true;
      packs.set(p.id, cur);
    }
  }
  return { packs: [...packs.values()].map(p => ({ ...p, added: p.items.filter(i => i.added).length })), online: !!on.data, onlineError: on.error, catalogUrl: catalogUrl() };
}

async function packItemBytes(ref, url) {
  const [pack, file] = String(ref).split('/');
  if (!/^[\w-]+$/.test(pack || '') || !/^[\w-]+\.gif$/.test(file || '')) throw new Error('bad picture name');
  const local = path.join(BUNDLED, pack, file);
  if (fs.existsSync(local)) return fs.readFileSync(local);
  if (!url) throw new Error('That picture is only online and has no address');
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`download failed (HTTP ${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

/** Add one picture, or a whole pack, from the catalog to the library. */
async function addFromCatalog({ packId, refs }) {
  const cat = await catalog();
  const wanted = cat.packs.flatMap(p => p.items.map(i => ({ ...i, pack: p.id })))
    .filter(i => (packId && i.pack === packId) || (refs && refs.includes(i.ref)));
  if (!wanted.length) throw new Error('Nothing to add');
  const added = [], errors = [];
  for (const it of wanted) {
    try { added.push(add(await packItemBytes(it.ref, it.url), { name: it.name, source: it.source === 'online' ? 'online' : 'pack', pack: it.pack, ref: it.ref })); }
    catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  return { added, errors };
}

/** Serve a catalog picture's GIF for previews (bundled from disk, online ones fetched). */
async function catalogGif(ref) {
  const cat = await catalog();
  const it = cat.packs.flatMap(p => p.items).find(i => i.ref === ref);
  if (!it) throw new Error('Picture not found');
  return packItemBytes(ref, it.url);
}

// ---------- links ----------
async function fetchLink(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('That is not a web address'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Use an http or https link');
  const r = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { Accept: 'image/*' } });
  if (!r.ok) throw new Error(`The site answered HTTP ${r.status}`);
  const type = String(r.headers.get('content-type') || '').split(';')[0];
  if (!/^image\//.test(type)) throw new Error('That link is a web page, not a picture. Right-click the picture and copy the image address instead.');
  const len = Number(r.headers.get('content-length') || 0);
  if (len > 25e6) throw new Error('That picture is over 25 MB');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 25e6) throw new Error('That picture is over 25 MB');
  return { type, bytes: buf, name: decodeURIComponent(u.pathname.split('/').pop() || 'Picture') };
}

// ---------- sharing ----------
function exportPack(ids, name = 'My pictures') {
  const pick = ids?.length ? ids.map(get).filter(Boolean) : list();
  return { wledPanelPictures: 1, name, exportedAt: new Date().toISOString(), items: pick.map(m => ({ name: m.name, gif: gifBytes(m.id).toString('base64') })) };
}
function importPack(pack) {
  if (!pack || !Array.isArray(pack.items)) throw new Error('That is not a picture pack from WLED Panel');
  const added = [], errors = [];
  for (const it of pack.items.slice(0, 200)) {
    try { added.push(add(Buffer.from(String(it.gif || ''), 'base64'), { name: it.name, source: 'import' })); }
    catch (e) { errors.push(`${it.name || 'Picture'}: ${e.message}`); }
  }
  return { added, errors };
}

function setCatalogUrl(url) {
  const s = store.get().settings;
  if (!url) delete s.mediaCatalog;
  else { new URL(url); s.mediaCatalog = String(url); }
  store.save();
  online = { at: 0, data: null, error: null };
  return { catalogUrl: catalogUrl() };
}

module.exports = { add, list, get, gifBytes, rename, remove, frames, fitted, catalog, addFromCatalog, catalogGif, fetchLink, exportPack, importPack, setCatalogUrl, DEFAULT_CATALOG, MAX_SIDE };
