// Your own translations, kept safe through updates.
//
// The built-in language files (public/lang/) are replaced by every update. Translations made in
// the panel (Settings > Look and feel > Your own translation) are saved in the data folder
// (<data>/lang/<code>.json) instead, which updates never touch. When the panel loads a language it
// takes the built-in file and puts your own lines on top. Strings added by an update show the
// built-in translation, or English when there is none yet, until you translate them.
//
// Only lines that differ from the built-in translation are saved, so fixes that come with an
// update still reach the lines you didn't change.
const fs = require('fs');
const path = require('path');
const store = require('./store');

const BUILTIN = path.join(__dirname, '..', 'public', 'lang');
const DIR = path.join(store.DATA_DIR, 'lang');
const CODE = /^[a-z]{2}(-[A-Za-z]{2,4})?$/; // same rule as tools/i18n-extract.js
const MAX_LEN = 4000; // one line of text
const MAX_LINES = 20000;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const validCode = c => typeof c === 'string' && CODE.test(c) && c !== 'en';
const builtin = code => (CODE.test(code) ? readJson(path.join(BUILTIN, code + '.json')) : null);
const own = code => (validCode(code) ? readJson(path.join(DIR, code + '.json')) : null);
const english = () => Object.keys(builtin('en')?.strings || {});
const cleanName = (n, fallback) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || fallback;

function ownCodes() {
  let files = [];
  try { files = fs.readdirSync(DIR); } catch { return []; }
  return files.filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(validCode).sort();
}

// The language menu: the built-in languages plus any you added yourself. own = you have changes.
function languages() {
  const list = (readJson(path.join(BUILTIN, 'languages.json')) || [{ code: 'en', name: 'English' }]).map(l => ({ ...l }));
  for (const code of ownCodes()) {
    const hit = list.find(l => l.code === code);
    if (hit) { hit.own = true; continue; }
    list.push({ code, name: cleanName(own(code)?._meta?.name, code), own: true });
  }
  return list;
}

// The file the panel loads: the built-in translation with your own lines on top.
function merged(code) {
  const b = builtin(code), o = own(code);
  if (!o) return b;
  const strings = { ...(b?.strings || {}) };
  for (const [k, v] of Object.entries(o.strings || {})) if (typeof v === 'string' && v) strings[k] = v;
  return { _meta: { ...(b?._meta || {}), code, name: cleanName(o._meta?.name, b?._meta?.name || code), own: true }, strings };
}

// A complete file to download: every current English line, with your translation, the built-in
// one, or empty (not translated yet). Lines the app no longer uses go to "_unused".
// No code (or English): a blank file to start a new language.
function exportFile(code) {
  const keys = english();
  if (!validCode(code)) {
    return { _meta: { code: 'xx', name: 'My language', note: 'Set "code" (for example "pl" or "pt-BR") and "name" (in its own language), fill in the right side, then use Import in the panel.' }, strings: Object.fromEntries(keys.map(k => [k, ''])) };
  }
  const m = merged(code) || { _meta: {}, strings: {} };
  const strings = Object.fromEntries(keys.map(k => [k, m.strings[k] || '']));
  const unused = Object.fromEntries(Object.entries({ ...(builtin(code)?._unused || {}), ...(own(code)?._unused || {}), ...m.strings }).filter(([k, v]) => v && !(k in strings)));
  const done = keys.filter(k => strings[k]).length;
  const out = { _meta: { code, name: m._meta.name || code, note: `${done} of ${keys.length} lines translated. Empty = not translated yet (the panel shows English). Import this file in the panel to use it.` }, strings };
  if (Object.keys(unused).length) out._unused = unused;
  return out;
}

// Save a translation file (from Import). Keeps only lines that differ from the built-in one.
function importFile(file, fallbackCode) {
  if (!file || typeof file !== 'object' || typeof file.strings !== 'object' || !file.strings) throw new Error('That is not a language file (it has no "strings")');
  const code = file._meta?.code && file._meta.code !== 'xx' ? file._meta.code : fallbackCode;
  if (!validCode(code)) throw new Error('Set "code" in the file to a language code such as "fr" or "pt-BR"');
  const base = builtin(code)?.strings || {};
  const keys = new Set(english());
  const strings = {}, unused = {};
  let n = 0;
  for (const [k, v] of Object.entries({ ...(file._unused || {}), ...file.strings })) {
    if (typeof k !== 'string' || typeof v !== 'string' || !v.trim() || k.length > MAX_LEN || v.length > MAX_LEN) continue;
    if (v === base[k]) continue;
    if (++n > MAX_LINES) throw new Error('That file has too many lines');
    (keys.has(k) ? strings : unused)[k] = v;
  }
  const name = cleanName(file._meta?.name, builtin(code)?._meta?.name || code);
  fs.mkdirSync(DIR, { recursive: true });
  const f = path.join(DIR, code + '.json');
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ _meta: { code, name }, strings, ...(Object.keys(unused).length ? { _unused: unused } : {}) }, null, 1) + '\n');
  fs.renameSync(tmp, f);
  const all = merged(code).strings;
  return { code, name, changed: Object.keys(strings).length, translated: [...keys].filter(k => all[k]).length, total: keys.size };
}

// Go back to the built-in translation.
function remove(code) {
  if (!validCode(code)) return false;
  try { fs.unlinkSync(path.join(DIR, code + '.json')); return true; } catch { return false; }
}

module.exports = { languages, merged, exportFile, importFile, remove, validCode };
