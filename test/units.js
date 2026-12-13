// Feet / meters switch (public/units.js): conversions, the automatic choice, and no drift.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'units.js'), 'utf8');
function load({ lang = 'en', device = 'en-US', stored = null } = {}) {
  const store = new Map(stored ? [['wledpanel.units', stored]] : []);
  const window = { I18N: { lang }, dispatchEvent() {} };
  const ctx = {
    window, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    navigator: { languages: [device], language: device },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    document: { readyState: 'complete', getElementById: () => null },
  };
  vm.runInNewContext(src, ctx);
  return window.Units;
}

// Automatic choice follows the language (and English regions that use meters).
assert.strictEqual(load({ lang: 'en', device: 'en-US' }).unit, 'ft');
assert.strictEqual(load({ lang: 'en', device: 'en' }).unit, 'ft');
assert.strictEqual(load({ lang: 'en', device: 'en-GB' }).unit, 'm');
assert.strictEqual(load({ lang: 'fr', device: 'fr-FR' }).unit, 'm');
assert.strictEqual(load({ lang: 'de', device: 'en-US' }).unit, 'm');
// A saved choice wins.
assert.strictEqual(load({ lang: 'fr', stored: 'ft' }).unit, 'ft');
assert.strictEqual(load({ lang: 'en', device: 'en-US', stored: 'm' }).unit, 'm');

const m = load({ stored: 'm' });
assert.ok(Math.abs(m.show(100) - 30.48) < 1e-9);
assert.ok(Math.abs(m.toFeet(1) - 3.28084) < 1e-5);
assert.ok(Math.abs(m.perShow(1.08) - 1.08 / 0.3048) < 1e-9); // LEDs per foot -> per meter
assert.ok(Math.abs(m.perToFeet(m.perShow(18.29)) - 18.29) < 1e-9);
assert.strictEqual(m.fmt(100), '30.48 m');
assert.strictEqual(m.step(0.5), 0.1);
assert.ok(Math.abs(m.show(m.snap(3.3)) - 1.0) < 1e-9); // 3.3 ft = 1.006 m -> 1.0 m

const ft = load({ stored: 'ft' });
assert.strictEqual(ft.show(12.5), 12.5);
assert.strictEqual(ft.toFeet(12.5), 12.5);
assert.strictEqual(ft.fmt(12.5), '12.5 ft');
assert.strictEqual(ft.snap(3.3), 3.5);

// Saved values are feet: showing them in meters and back never changes them.
for (const v of [0.5, 1.08, 44, 108.333, 7.25]) assert.ok(Math.abs(m.toFeet(m.show(v)) - v) < 1e-9);

console.log('units: all good');
