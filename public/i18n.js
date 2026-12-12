// Languages. The panel is written in English; a language file (public/lang/<code>.json) maps
// each English string to its translation. This script translates the page as it is drawn:
// every text, tooltip, placeholder and pop-up message whose English text is in the file is
// swapped for the translation, including text the app adds later. Anything not in the file
// (or left empty) stays English, so a half-finished translation still works.
//
// Strings with values that change at run time use {0}, {1}, ...: "{0} of {1} LEDs seen"
// matches "120 of 300 LEDs seen". A translation may put them in any order.
//
// The choice is saved per browser ("wledpanel.lang"): "auto" follows the device language.
// To add or update strings, run: node tools/i18n-extract.js
(() => {
  const KEY = 'wledpanel.lang';
  const BASE = 'lang/';
  const pref = (() => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } })();
  const deviceLangs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']).map(l => String(l));

  // Same rule as tools/i18n-extract.js: icons and symbols at either end are not part of the key.
  const LEAD = /^[^\p{L}\p{N}{("'¿¡]+/u;
  const TRAIL = /[^\p{L}\p{N}}).?!:…%"'’]+$/u;
  const norm = s => s.replace(/\s+/g, ' ').trim();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const exact = new Map();
  const raw = new Map(); // every translated key as written, for I18N.t('… {0} …', value)
  let patterns = [];
  let active = false;
  let current = 'en';
  let languagesP = null;

  const languages = () => languagesP || (languagesP = fetch(BASE + 'languages.json').then(r => (r.ok ? r.json() : [])).catch(() => []).then(l => (l.length ? l : [{ code: 'en', name: 'English' }])));

  function load(dict) {
    exact.clear(); raw.clear();
    const pats = [];
    for (const [k, v] of Object.entries(dict.strings || {})) {
      if (!v || typeof v !== 'string') continue;
      raw.set(k, v);
      if (!/\{\d+\}/.test(k)) { exact.set(k, v); continue; }
      const order = [];
      const lits = [];
      const src = k.split(/\{(\d+)\}/).map((part, i) => {
        if (i % 2) { order.push(Number(part)); return '(.*?)'; }
        if (part.trim()) lits.push(part.trim());
        return esc(part);
      }).join('');
      if (!lits.length) continue; // nothing but values: can't tell it apart from anything else
      pats.push({ re: new RegExp('^' + src + '$', 's'), order, out: v, needle: lits.sort((a, b) => b.length - a.length)[0], weight: lits.join('').length });
    }
    patterns = pats.sort((a, b) => b.weight - a.weight);
  }

  function lookup(s, depth) {
    const hit = exact.get(s);
    if (hit !== undefined) return hit;
    for (const p of patterns) {
      if (!s.includes(p.needle)) continue;
      const m = p.re.exec(s);
      if (!m) continue;
      const vals = [];
      p.order.forEach((n, i) => { vals[n] = depth < 1 ? (tr(m[i + 1], depth + 1) ?? m[i + 1]) : m[i + 1]; });
      return p.out.replace(/\{(\d+)\}/g, (all, n) => (vals[n] !== undefined ? vals[n] : all));
    }
    return null;
  }

  // Translation of one piece of text, or null when the file doesn't have it.
  function tr(text, depth = 0) {
    if (!active || text == null) return null;
    const s = norm(String(text));
    if (!s || !/\p{L}/u.test(s)) return null;
    let r = lookup(s, depth);
    if (r !== null) return r;
    const lead = (s.match(LEAD) || [''])[0];
    const rest = s.slice(lead.length);
    const trail = (rest.match(TRAIL) || [''])[0];
    const core = rest.slice(0, rest.length - trail.length);
    if (core && core !== s) {
      r = lookup(core, depth);
      if (r !== null) return lead + r + trail;
    }
    // "Scenes:" when only "Scenes" is known.
    if (/:$/.test(s)) { r = tr(s.slice(0, -1), depth); if (r !== null) return r + ':'; }
    // "Christmas · Day": parts joined with a dot, each translated on its own.
    if (s.includes(' · ')) {
      const parts = s.split(' · ');
      const out = parts.map(x => tr(x, depth));
      if (out.some(x => x !== null)) return out.map((x, i) => x ?? parts[i]).join(' · ');
    }
    // "1 Find", "2. Name": a step number in front of a known string.
    const num = s.match(/^(\d+[.)]?\s+)(\D.*)$/);
    if (num) { r = tr(num[2], depth); if (r !== null) return num[1] + r; }
    return null;
  }
  // Multi-line messages (pop-ups): try the whole message, then line by line.
  const trMessage = msg => {
    if (!active || typeof msg !== 'string') return msg;
    const whole = tr(msg);
    if (whole !== null) return whole;
    return msg.split('\n').map(line => { const t = tr(line); return t === null ? line : line.match(/^\s*/)[0] + t; }).join('\n');
  };

  // ---- translating the page ----
  const SKIP = 'script,style,textarea,code,pre,noscript,[contenteditable=""],[contenteditable="true"],[data-no-i18n],.notranslate';
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const textDone = new WeakMap(); // text node -> the text we wrote
  const attrDone = new WeakMap(); // element -> { attr: the text we wrote }

  const skipped = el => !el || !!el.closest(SKIP);

  function doText(node) {
    const cur = node.nodeValue;
    if (textDone.get(node) === cur) return;
    if (!cur || !/\p{L}/u.test(cur) || skipped(node.parentElement)) return;
    const t = tr(cur);
    if (t === null) { textDone.delete(node); return; }
    const out = cur.match(/^\s*/)[0] + t + cur.match(/\s*$/)[0];
    textDone.set(node, out);
    if (out !== cur) node.nodeValue = out;
  }
  function doAttr(el, name) {
    const cur = el.getAttribute(name);
    if (cur == null) return;
    const done = attrDone.get(el) || {};
    if (done[name] === cur) return;
    if (skipped(el)) return;
    const t = tr(cur);
    if (t === null) return;
    done[name] = t;
    attrDone.set(el, done);
    if (t !== cur) el.setAttribute(name, t);
  }
  function doButtonValue(el) {
    if (el.tagName !== 'INPUT' || !/^(button|submit|reset)$/i.test(el.type)) return;
    doAttr(el, 'value');
  }
  function walk(root) {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1 && skipped(root)) return;
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: n => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = root.nodeType === 1 ? root : tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === 3) doText(n);
      else { for (const a of ATTRS) if (n.hasAttribute(a)) doAttr(n, a); doButtonValue(n); }
    }
  }

  function start() {
    walk(document.documentElement);
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') { if (m.attributeName === 'value') doButtonValue(m.target); else doAttr(m.target, m.attributeName); }
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'value'] });
    const { alert, confirm, prompt } = window;
    window.alert = m => alert.call(window, trMessage(m));
    window.confirm = m => confirm.call(window, trMessage(m));
    window.prompt = (m, d) => prompt.call(window, trMessage(m), d);
  }

  // ---- choosing the language ----
  async function pick() {
    if (pref === 'en') return null;
    const list = await languages();
    const codes = list.map(l => l.code);
    if (pref !== 'auto') return codes.includes(pref) ? pref : null;
    for (const l of deviceLangs) {
      if (codes.includes(l)) return l === 'en' ? null : l;
      const base = l.split('-')[0];
      if (codes.includes(base)) return base === 'en' ? null : base;
      if (base === 'en') return null;
    }
    return null;
  }

  // Hide the page for a moment so English doesn't flash before the translation (never
  // longer than 2.5 s, and never for English devices).
  const maybeOther = pref !== 'en' && !(pref === 'auto' && /^en\b/i.test(deviceLangs[0]));
  const hide = document.createElement('style');
  if (maybeOther) { hide.textContent = 'body{visibility:hidden}'; document.head.appendChild(hide); setTimeout(() => hide.remove(), 2500); }
  const domReady = new Promise(r => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r()));

  const ready = (async () => {
    try {
      const code = maybeOther ? await pick() : null;
      if (code) {
        const r = await fetch(BASE + code + '.json');
        if (r.ok) { load(await r.json()); active = true; current = code; }
      }
    } catch (e) { console.warn('Language file could not be loaded', e); }
    await domReady;
    if (active) { document.documentElement.lang = current; start(); }
    hide.remove();
    return current;
  })();

  // The language menu in "Look and feel".
  domReady.then(async () => {
    const sel = document.getElementById('langSel');
    if (!sel) return;
    const list = await languages();
    for (const l of list) {
      const o = document.createElement('option');
      o.value = l.code; o.textContent = l.name; o.setAttribute('data-no-i18n', '');
      sel.appendChild(o);
    }
    sel.value = list.some(l => l.code === pref) ? pref : 'auto';
    sel.addEventListener('change', () => {
      try { localStorage.setItem(KEY, sel.value); } catch {}
      location.reload();
    });
  });

  window.I18N = {
    ready,
    get lang() { return current; },
    // t('English text') -> translation, or the English text when there is none.
    t: (s, ...vals) => { const out = (active && raw.get(norm(String(s)))) || tr(s) || String(s); return vals.length ? out.replace(/\{(\d+)\}/g, (a, n) => (vals[n] !== undefined ? vals[n] : a)) : out; },
    languages,
    set: code => { try { localStorage.setItem(KEY, code); } catch {} location.reload(); },
  };
})();
