#!/usr/bin/env node
// Collects every piece of interface text from the panel and writes the language files.
//
//   node tools/i18n-extract.js
//
// - public/lang/en.json gets every English string (the master list, English -> English).
// - Every other public/lang/<code>.json keeps its translations, gains any new strings
//   with an empty value (empty = not translated yet, the panel shows English), and loses
//   strings that are no longer in the app (they move to "_unused" so no work is lost).
//
// Text is found in public/index.html, the scripts in public/, and user-facing messages in
// lib/ (sentences only). Values that change at run time are written as {0}, {1}, ...
// Run it after changing interface text, then send the language files to translators.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LANG_DIR = path.join(ROOT, 'public', 'lang');

// ---- a small JavaScript tokenizer: finds string and template literals ----------------
const KEYWORDS_BEFORE_EXPR = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'do', 'else', 'yield', 'await']);
function scanJs(src) {
  const out = [];
  let i = 0;
  // Returns the index just after the scan stops. With stopAtBrace, stops at the "}" that
  // closes a template ${...} expression.
  function scan(stopAtBrace) {
    let depth = 0;
    let prev = ''; // 'val' when the previous token ends a value (so "/" is division)
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (c === '"' || c === "'") { out.push({ type: 'str', value: readQuoted(c) }); prev = 'val'; continue; }
      if (c === '`') { out.push({ type: 'tpl', parts: readTemplate() }); prev = 'val'; continue; }
      if (c === '/') {
        if (prev === 'val') { i++; prev = ''; continue; }
        readRegex(); prev = 'val'; continue;
      }
      if (/[A-Za-z_$À-￿]/.test(c)) {
        let j = i; while (j < src.length && /[\w$À-￿]/.test(src[j])) j++;
        const word = src.slice(i, j); i = j;
        prev = KEYWORDS_BEFORE_EXPR.has(word) ? '' : 'val';
        continue;
      }
      if (/[0-9]/.test(c)) { while (i < src.length && /[\w.]/.test(src[i])) i++; prev = 'val'; continue; }
      if (c === '{') { depth++; i++; prev = ''; continue; }
      if (c === '}') {
        if (stopAtBrace && depth === 0) { i++; return; }
        depth--; i++; prev = 'val'; continue;
      }
      if (c === ')' || c === ']') { i++; prev = 'val'; continue; }
      i++; prev = '';
    }
  }
  function readQuoted(q) {
    let s = ''; i++;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { s += unescape1(); continue; }
      if (src[i] === '\n') break; // broken string: stop
      s += src[i++];
    }
    i++;
    return s;
  }
  function unescape1() {
    const e = src[i + 1];
    const map = { n: '\n', t: '\t', r: '', b: '', f: '', v: '', 0: '' };
    if (e === 'u') {
      if (src[i + 2] === '{') { const end = src.indexOf('}', i); const cp = parseInt(src.slice(i + 3, end), 16); i = end + 1; return String.fromCodePoint(cp); }
      const cp = parseInt(src.slice(i + 2, i + 6), 16); i += 6; return String.fromCharCode(cp);
    }
    if (e === 'x') { const cp = parseInt(src.slice(i + 2, i + 4), 16); i += 4; return String.fromCharCode(cp); }
    if (e === '\n') { i += 2; return ''; }
    i += 2;
    return e in map ? map[e] : e;
  }
  function readTemplate() {
    const parts = [''];
    i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { parts[parts.length - 1] += unescape1(); continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        scan(true);
        parts.push(null, ''); // null marks a run-time value
        continue;
      }
      parts[parts.length - 1] += src[i++];
    }
    i++;
    return parts;
  }
  function readRegex() {
    i++;
    let cls = false;
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') break;
      if (cls) { if (c === ']') cls = false; }
      else if (c === '[') cls = true;
      else if (c === '/') { i++; break; }
      i++;
    }
    while (i < src.length && /[a-z]/i.test(src[i])) i++;
  }
  scan(false);
  return out;
}

// ---- turning literals into interface strings -----------------------------------------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', middot: '·', times: '×', rarr: '→', larr: '←', deg: '°', mdash: '—', ndash: '–', copy: '©' };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()] ?? m;
});
const norm = s => s.replace(/\s+/g, ' ').trim();
// Same rule the panel uses at run time (public/i18n.js): leading/trailing icons and symbols
// are not part of the key, so "🎨 Themes" and "Themes" share one translation.
const LEAD = /^[^\p{L}\p{N}{("'¿¡]+/u;
const TRAIL = /[^\p{L}\p{N}}).?!:…%"'’]+$/u;
const strip = s => s.replace(LEAD, '').replace(TRAIL, '');

const looksHtml = s => /<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/i.test(s);
const ATTRS = /\s(?:title|placeholder|aria-label|alt|data-tip)\s*=\s*("([^"]*)"|'([^']*)')/gi;

function htmlPieces(html) {
  const pieces = [];
  for (const m of html.matchAll(ATTRS)) pieces.push({ text: m[2] ?? m[3], html: true });
  html = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  for (const t of html.split(/<[^<>]*>/)) pieces.push({ text: t, html: true });
  return pieces;
}

function isUiText(s, { html, strict }) {
  if (!/\p{L}{2,}/u.test(s)) return false;
  const bare = s.replace(/\{\d+\}/g, 'X');
  if (/https?:|www\.|\.(js|json|css|png|svg|html|jpg|gif|local)\b|^[#.]?[\w-]+\[|^#|^\.|@/.test(s)) return false;
  if (/[;=<>[\]\\|`$^]|=>|\(\)|\{|\}/.test(bare)) return false;
  if (/^(GET|POST|PUT|DELETE|PATCH|Content-Type|Authorization|Accept|Escape|Enter|Tab|Backspace|Arrow\w+|Shift|Control|Meta|Alt)$/.test(s)) return false;
  if (/\d+px\b|system-ui|sans-serif|monospace/.test(s)) return false; // canvas fonts
  if (/^[A-Z0-9_]+$/.test(s)) return false; // CONSTANTS, FPS, LED on their own
  const spaced = s.includes(' ');
  if (!spaced) {
    if (/^\p{Lu}[\p{Ll}'’]+(-\p{Ll}+)?[.!?…:]?$/u.test(s)) return !strict || html;
    return html && /^\p{Ll}+$/u.test(s) && s.length > 2;
  }
  if (html) return true;
  const startsUpper = /^[\p{Lu}0-9{]/u.test(s);
  const sentence = /[.!?…]$/.test(s);
  if (strict) return startsUpper && s.split(' ').length >= 2 && !/^\p{Lu}\w*Error\b/u.test(s);
  if (startsUpper || sentence) return true;
  return false;
}

function addCandidate(set, raw, ctx) {
  let s = norm(decode(raw));
  s = strip(s);
  if (!s || s.length > 600) return;
  if (/^\{\d+\}$/.test(s)) return;
  if (isUiText(s, ctx)) set.add(s);
}

function fromJs(src, set, strict) {
  for (const tok of scanJs(src)) {
    let s;
    if (tok.type === 'str') s = tok.value;
    else { let k = 0; s = tok.parts.map(p => (p === null ? `{${k++}}` : p)).join(''); }
    if (looksHtml(s)) {
      // Renumber placeholders inside each text run so every run starts at {0}.
      for (const p of htmlPieces(s)) {
        let k = 0;
        const t = p.text.replace(/\{\d+\}/g, () => `{${k++}}`);
        addCandidate(set, t, { html: true, strict: false });
      }
    } else addCandidate(set, s, { html: false, strict });
  }
}

function collect() {
  const set = new Set();
  const pub = path.join(ROOT, 'public');
  for (const p of htmlPieces(fs.readFileSync(path.join(pub, 'index.html'), 'utf8'))) addCandidate(set, p.text, { html: true });
  const title = fs.readFileSync(path.join(pub, 'index.html'), 'utf8').match(/<title>([^<]*)/);
  if (title) addCandidate(set, title[1], { html: true });
  const SKIP_PUBLIC = new Set(['i18n.js', 'gif.js', 'mapdecode.js']);
  for (const f of fs.readdirSync(pub).filter(f => f.endsWith('.js') && !SKIP_PUBLIC.has(f)).sort()) fromJs(fs.readFileSync(path.join(pub, f), 'utf8'), set, false);
  // Server messages that reach the screen (health alerts, errors, theme names, ...).
  const SKIP_LIB = new Set(['mqtt.js', 'analyser.js', 'matrixfx.js', 'report.js']); // report.js: bug reports stay English
  for (const f of fs.readdirSync(path.join(ROOT, 'lib')).filter(f => f.endsWith('.js') && !SKIP_LIB.has(f)).sort()) fromJs(fs.readFileSync(path.join(ROOT, 'lib', f), 'utf8'), set, true);
  return [...set].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : 1));
}

function main() {
  const keys = collect();
  fs.mkdirSync(LANG_DIR, { recursive: true });
  const en = { _meta: { code: 'en', name: 'English', note: 'Master list made by tools/i18n-extract.js. Do not translate this file: copy it, or edit the file for your language.' }, strings: Object.fromEntries(keys.map(k => [k, k])) };
  fs.writeFileSync(path.join(LANG_DIR, 'en.json'), JSON.stringify(en, null, 1) + '\n');
  const langs = [{ code: 'en', name: 'English' }];
  for (const f of fs.readdirSync(LANG_DIR).filter(f => /^[a-z]{2}(-[A-Za-z]{2,4})?\.json$/.test(f) && f !== 'en.json').sort()) {
    const file = path.join(LANG_DIR, f);
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    const old = { ...(cur._unused || {}), ...(cur.strings || {}) };
    const strings = {};
    for (const k of keys) strings[k] = old[k] ?? '';
    const unused = Object.fromEntries(Object.entries(old).filter(([k, v]) => !(k in strings) && v));
    const next = { _meta: cur._meta, strings };
    if (Object.keys(unused).length) next._unused = unused;
    fs.writeFileSync(file, JSON.stringify(next, null, 1) + '\n');
    const done = keys.filter(k => strings[k]).length;
    langs.push({ code: cur._meta.code, name: cur._meta.name });
    console.log(`${f}: ${done} of ${keys.length} translated`);
  }
  fs.writeFileSync(path.join(LANG_DIR, 'languages.json'), JSON.stringify(langs, null, 1) + '\n');
  console.log(`en.json: ${keys.length} strings`);
}

if (require.main === module) main();
module.exports = { collect, scanJs };
