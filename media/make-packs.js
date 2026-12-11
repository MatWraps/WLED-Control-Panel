// Draws the picture packs that ship with the panel (and are offered online from this folder on GitHub).
// Every picture is original pixel art made here from simple shapes, so the packs are free to share (MIT, like the app).
// Run: node media/make-packs.js   -> writes media/<pack>/<item>.gif and media/index.json
// To add a pack: add an entry to PACKS below (or drop GIFs in a new folder and list them in index.json by hand).
const fs = require('fs');
const path = require('path');
const GIF = require('../public/gif.js');
const { EFFECTS, bake } = require('../lib/matrixfx');

const S = 32; // pictures are 32 x 32; the panel fits them to any matrix (fill, fit or stretch)
const SS = 4; // supersampling for smooth edges

// ---------- tiny drawing kit ----------
function canvas(w = S, h = S, bg = [0, 0, 0]) {
  const c = { w, h, px: new Float32Array(w * h * 3) };
  for (let i = 0; i < w * h; i++) c.px.set(bg, i * 3);
  return c;
}
// Fill every pixel where inside(x, y) (in pixel units, sub-pixel sampled) with color, blended by coverage.
function fill(c, inside, col, alpha = 1) {
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    let n = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) if (inside(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) n++;
    if (!n) continue;
    const a = (n / (SS * SS)) * alpha, i = (y * c.w + x) * 3;
    const cc = typeof col === 'function' ? col(x, y) : col;
    c.px[i] += (cc[0] - c.px[i]) * a; c.px[i + 1] += (cc[1] - c.px[i + 1]) * a; c.px[i + 2] += (cc[2] - c.px[i + 2]) * a;
  }
}
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const ellipse = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const rect = (x0, y0, x1, y1) => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
function poly(pts) {
  return (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}
const and = (a, b) => (x, y) => a(x, y) && b(x, y);
const not = a => (x, y) => !a(x, y);
const or = (...fs) => (x, y) => fs.some(f => f(x, y));
function dot(c, x, y, col, a = 1) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= c.w || y >= c.h) return; const i = (y * c.w + x) * 3; for (let k = 0; k < 3; k++) c.px[i + k] += (col[k] - c.px[i + k]) * a; }
const out = c => ({ rgb: Uint8Array.from(c.px, v => Math.max(0, Math.min(255, v))) });
const rand = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(42);
const hsv = (h, s, v) => { h = ((h % 1) + 1) % 1; const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s); return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6].map(k => k * 255); };

// Snow in the background, shared by a few pictures.
const flakes = Array.from({ length: 22 }, () => ({ x: rand() * S, y: rand() * S, v: 0.5 + rand() * 0.8 }));
function snow(c, f, n = 16, a = 0.9) { for (let i = 0; i < flakes.length; i++) { const k = flakes[i]; dot(c, (k.x + Math.sin(f / 3 + i) * 0.6) % S, (k.y + f * k.v * (32 / n)) % S, [255, 255, 255], a); } }

// ---------- pictures ----------
const ART = {
  christmas: {
    name: 'Christmas', desc: 'Tree, snowman, candy cane, present and a wreath.',
    items: {
      tree: { name: 'Christmas tree', frames: 12, ms: 160, draw(f) {
        const c = canvas(S, S, [2, 4, 18]);
        snow(c, f, 12, 0.5);
        fill(c, rect(14, 26, 18, 31), [110, 60, 20]);
        for (const [y0, y1, hw] of [[5, 14, 6], [10, 20, 9], [15, 27, 12]]) fill(c, poly([[16, y0], [16 - hw, y1], [16 + hw, y1]]), (x, y) => [10, 110 + (y % 3) * 15, 35]);
        const star = [...Array(10)].map((_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 1.3 : 3.2; return [16 + Math.cos(a) * r, 4.5 + Math.sin(a) * r]; });
        fill(c, poly(star), [255, 220, 60 + 40 * Math.sin(f)]);
        const lights = [[13, 11], [19, 12], [10, 16], [16, 17], [22, 18], [8, 22], [14, 23], [20, 24], [25, 24], [11, 19]];
        const cols = [[255, 40, 40], [255, 200, 40], [60, 140, 255], [255, 80, 200]];
        lights.forEach(([x, y], i) => { const on = (f + i * 5) % 6 < 4; dot(c, x, y, cols[i % 4], on ? 1 : 0.25); });
        return c;
      } },
      snowman: { name: 'Snowman', frames: 16, ms: 120, draw(f) {
        const c = canvas(S, S, [4, 8, 30]);
        fill(c, rect(0, 28, 32, 32), [200, 210, 235]);
        snow(c, f, 16);
        fill(c, circle(16, 23, 7), [235, 240, 255]); fill(c, circle(16, 13, 5), [235, 240, 255]);
        fill(c, rect(11, 4, 21, 6), [30, 30, 30]); fill(c, rect(13, -1, 19, 5), [30, 30, 30]); fill(c, rect(13, 3, 19, 4), [200, 20, 20]);
        dot(c, 14, 12, [0, 0, 0]); dot(c, 18, 12, [0, 0, 0]); fill(c, poly([[16, 13.5], [21, 14.5], [16, 15]]), [255, 120, 20]);
        fill(c, rect(11, 17, 21, 19), [200, 30, 30]); fill(c, rect(17, 17, 19, 23), [200, 30, 30]);
        for (const y of [21, 24, 27]) dot(c, 16, y, [20, 20, 20]);
        const wave = Math.sin(f / 16 * Math.PI * 2) * 2;
        fill(c, poly([[9, 21], [3, 16 + wave], [3.8, 15.4 + wave], [9.5, 20]]), [110, 70, 30]);
        fill(c, poly([[23, 21], [29, 17], [29.6, 17.8], [23.5, 22]]), [110, 70, 30]);
        return c;
      } },
      'candy-cane': { name: 'Candy cane', frames: 10, ms: 100, draw(f) {
        const c = canvas(S, S, [10, 0, 6]);
        const hook = and(and(circle(13, 10, 7), not(circle(13, 10, 3.3))), (x, y) => y <= 10.5);
        const shaft = rect(16.6, 10, 20.2, 30);
        const stripe = (x, y) => (Math.floor((x + y + f * 0.8) / 2.5) % 2 === 0 ? [255, 255, 255] : [220, 20, 30]);
        fill(c, or(hook, shaft), stripe);
        for (let i = 0; i < 3; i++) { const a = f / 10 * Math.PI * 2 + i * 2.1; dot(c, 24 + Math.cos(a) * 5, 8 + Math.sin(a) * 4, [255, 255, 200], 0.6 + 0.4 * Math.sin(a)); }
        return c;
      } },
      present: { name: 'Present', frames: 12, ms: 90, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        const hop = Math.abs(Math.sin(f / 12 * Math.PI * 2)) * 3;
        const y0 = 13 - hop;
        fill(c, rect(6, y0 + 5, 26, y0 + 18), [30, 150, 60]);
        fill(c, rect(5, y0 + 1, 27, y0 + 6), [40, 180, 75]);
        fill(c, or(rect(14.5, y0 + 1, 17.5, y0 + 18)), [230, 30, 40]);
        fill(c, ellipse(12.5, y0 - 0.5, 3.5, 2.2), [255, 50, 60]); fill(c, ellipse(19.5, y0 - 0.5, 3.5, 2.2), [255, 50, 60]);
        fill(c, circle(16, y0 + 0.5, 1.4), [200, 20, 30]);
        fill(c, ellipse(16, 31, 9 - hop, 1.2), [40, 40, 40]);
        return c;
      } },
      wreath: { name: 'Wreath', frames: 8, ms: 200, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        fill(c, and(circle(16, 15, 12), not(circle(16, 15, 6.5))), (x, y) => [10, 90 + ((x * 7 + y * 3) % 5) * 18, 30]);
        [[16, 3.5], [27, 15], [5, 15], [16, 26.5], [24, 7], [8, 7], [24, 23], [8, 23]].forEach(([x, y], i) => fill(c, circle(x, y, 1.3), (f + i) % 4 < 2 ? [255, 30, 30] : [255, 210, 60]));
        fill(c, poly([[16, 25], [11, 31], [14, 31], [16, 27]]), [220, 20, 30]); fill(c, poly([[16, 25], [21, 31], [18, 31], [16, 27]]), [220, 20, 30]);
        fill(c, ellipse(13, 25, 3, 1.8), [240, 30, 40]); fill(c, ellipse(19, 25, 3, 1.8), [240, 30, 40]);
        return c;
      } },
    },
  },
  halloween: {
    name: 'Halloween', desc: 'Jack-o\'-lantern, ghost, bats and eyes in the dark.',
    items: {
      pumpkin: { name: 'Jack-o\'-lantern', frames: 12, ms: 90, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        const glow = 0.75 + 0.25 * Math.sin(f * 2.1) * Math.sin(f * 0.7 + 1);
        fill(c, rect(15, 4, 18, 9), [60, 110, 20]);
        for (const [cx, rx] of [[10, 7], [22, 7], [16, 8]]) fill(c, ellipse(cx, 18, rx, 11), (x, y) => [230 - Math.abs(x - cx) * 6, 110 - Math.abs(x - cx) * 4, 0]);
        const lit = [255 * glow, 210 * glow, 40 * glow];
        fill(c, poly([[9, 14], [14, 14], [11.5, 10]]), lit); fill(c, poly([[18, 14], [23, 14], [20.5, 10]]), lit);
        fill(c, poly([[15, 18], [17, 18], [16, 16]]), lit);
        fill(c, poly([[7, 20], [25, 20], [23, 25], [20, 23], [18, 26], [16, 23.5], [14, 26], [12, 23], [9, 25]]), lit);
        return c;
      } },
      ghost: { name: 'Ghost', frames: 16, ms: 90, draw(f) {
        const c = canvas(S, S, [0, 0, 12]);
        const t = f / 16 * Math.PI * 2, dy = Math.sin(t) * 2.5, dx = Math.sin(t / 2) * 3;
        fill(c, or(circle(16 + dx, 12 + dy, 8), and(rect(8 + dx, 12 + dy, 24 + dx, 25 + dy), (x, y) => y < 24 + dy + Math.sin((x - dx) * 1.3 + t * 2) * 1.6)), [235, 240, 255], 0.95);
        fill(c, ellipse(13 + dx, 12 + dy, 1.5, 2.2), [10, 10, 30]); fill(c, ellipse(19 + dx, 12 + dy, 1.5, 2.2), [10, 10, 30]);
        fill(c, ellipse(16 + dx, 17 + dy, 1.8, 1.2 + Math.abs(Math.sin(t)) * 1.2), [10, 10, 30]);
        return c;
      } },
      bats: { name: 'Bats and moon', frames: 16, ms: 80, draw(f) {
        const c = canvas(S, S, [4, 0, 14]);
        fill(c, circle(22, 10, 7), [255, 240, 180]); fill(c, circle(19, 8, 1.5), [230, 215, 150]); fill(c, circle(24, 13, 1.2), [230, 215, 150]);
        const bat = (bx, by, flap) => {
          const up = flap ? -2 : 1.5;
          fill(c, poly([[bx, by], [bx - 3, by + up], [bx - 6, by + up + 1], [bx - 5, by + 1.5], [bx - 2, by + 1], [bx, by + 2], [bx + 2, by + 1], [bx + 5, by + 1.5], [bx + 6, by + up + 1], [bx + 3, by + up]]), [120, 80, 170]);
          fill(c, circle(bx, by + 0.8, 1.3), [120, 80, 170]);
        };
        bat(((f * 2.5) % 44) - 6, 18 + Math.sin(f / 2) * 2, f % 2);
        bat(((f * 2.5 + 22) % 44) - 6, 10 + Math.sin(f / 2 + 1) * 2, (f + 1) % 2);
        return c;
      } },
      eyes: { name: 'Eyes in the dark', frames: 20, ms: 100, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        const pairs = [[8, 8, 0, [255, 220, 0]], [22, 12, 7, [255, 40, 20]], [12, 22, 13, [120, 255, 60]], [24, 25, 4, [255, 220, 0]]];
        for (const [x, y, off, col] of pairs) {
          const k = (f + off) % 20; const open = k < 16 ? 1 : k === 16 || k === 19 ? 0.35 : 0;
          const look = Math.sin((f + off) / 4) * 0.8;
          if (!open) continue;
          for (const ex of [x - 2.5, x + 2.5]) { fill(c, ellipse(ex, y, 1.8, 1.3 * open), col); fill(c, ellipse(ex + look, y, 0.5, 1.0 * open), [0, 0, 0]); }
        }
        return c;
      } },
    },
  },
  celebrate: {
    name: 'Celebrations', desc: 'Hearts, a waving flag, a birthday cake and confetti.',
    items: {
      heart: { name: 'Beating heart', frames: 12, ms: 80, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        const beat = [1, 1.12, 1.02, 1.1, 1, 0.97, 0.97, 0.97, 0.97, 0.97, 0.97, 0.97][f];
        const heart = (x, y) => { const X = (x - 16) / (9 * beat), Y = -(y - 15) / (9 * beat); return (X * X + Y * Y - 1) ** 3 - X * X * Y ** 3 <= 0; };
        fill(c, heart, (x, y) => [230 + (y < 12 ? 25 : 0), 20 + (y < 10 ? 40 : 0), 50]);
        return c;
      } },
      flag: { name: 'Waving US flag', frames: 12, ms: 90, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          const wave = Math.sin(x / 5 - f / 12 * Math.PI * 2), yy = y - 6 - wave * 1.4;
          if (yy < 0 || yy >= 20) continue;
          const shade = 0.78 + 0.22 * Math.cos(x / 5 - f / 12 * Math.PI * 2);
          let col = Math.floor(yy / (20 / 13)) % 2 === 0 ? [200, 20, 40] : [255, 255, 255];
          if (x < 14 && yy < 10.8) col = ((x + Math.floor(yy)) % 3 === 0 && x % 2 === 0) ? [255, 255, 255] : [20, 40, 140];
          dot(c, x, y, col.map(v => v * shade));
        }
        return c;
      } },
      cake: { name: 'Birthday cake', frames: 10, ms: 110, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        fill(c, rect(5, 18, 27, 29), [240, 170, 200]); fill(c, rect(5, 18, 27, 21), [255, 250, 250]);
        for (let x = 6; x < 27; x += 3) fill(c, ellipse(x, 21, 1.2, 1.4 + (x % 2)), [255, 250, 250]);
        fill(c, rect(4, 28, 28, 30), [180, 180, 200]);
        [9, 14, 19, 24].forEach((x, i) => {
          fill(c, rect(x - 0.7, 11, x + 0.7, 18), [i % 2 ? 80 : 255, 160, i % 2 ? 255 : 80]);
          const fl = Math.sin(f * 1.9 + i * 2) * 0.6;
          fill(c, ellipse(x + fl * 0.5, 9, 1.2, 2), [255, 200, 40]); fill(c, ellipse(x + fl * 0.3, 9.6, 0.6, 1), [255, 255, 220]);
        });
        return c;
      } },
      confetti: { name: 'Confetti', frames: 16, ms: 80, draw(f) {
        const c = canvas(S, S, [0, 0, 0]);
        for (let i = 0; i < 40; i++) {
          const x0 = (i * 37) % S, sp = 0.8 + ((i * 13) % 7) / 6, y = ((i * 11) % S + f * sp * 2) % S, x = x0 + Math.sin(f / 3 + i) * 1.5;
          const col = hsv(i / 40, 0.9, 1);
          dot(c, x, y, col); if (i % 3 === 0) dot(c, x + 1, y, col, 0.7 * Math.abs(Math.sin(f / 2 + i)));
        }
        return c;
      } },
    },
  },
  loops: {
    name: 'Loops & patterns', desc: 'Seamless color loops: spiral, rings, checkers and a sunset.',
    items: {
      spiral: { name: 'Rainbow spiral', frames: 20, ms: 60, draw(f) {
        const c = canvas();
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = Math.atan2(y - 15.5, x - 15.5) / (Math.PI * 2), d = Math.hypot(x - 15.5, y - 15.5) / 16; dot(c, x, y, hsv(a + d - f / 20, 1, 1)); }
        return c;
      } },
      rings: { name: 'Pulse rings', frames: 16, ms: 70, draw(f) {
        const c = canvas();
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const d = Math.hypot(x - 15.5, y - 15.5), k = (d / 4 - f / 16 * 2) % 2; const v = Math.max(0, Math.cos((((k + 2) % 2) - 1) * Math.PI)) ** 3; dot(c, x, y, hsv(0.55 + d / 60, 0.8, v)); }
        return c;
      } },
      checkers: { name: 'Sliding checkers', frames: 16, ms: 70, draw(f) {
        const c = canvas();
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const on = (Math.floor((x + f / 2) / 4) + Math.floor((y + f / 4) / 4)) % 2; dot(c, x, y, on ? [255, 40, 120] : [30, 200, 255]); }
        return c;
      } },
      sunset: { name: 'Sunset', frames: 20, ms: 120, draw(f) {
        const c = canvas();
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = y / S; dot(c, x, y, [255 * (0.3 + k * 0.7), 80 + 100 * k, 120 * (1 - k)]); }
        fill(c, circle(16, 20, 7), [255, 220, 80]);
        for (let y = 21; y < S; y++) for (let x = 0; x < S; x++) { const w = Math.sin(x / 2 + y + f / 20 * Math.PI * 2) > 0.3; dot(c, x, y, w ? [255, 160, 60] : [40, 20, 80], y > 22 ? 0.85 : 0.5); }
        return c;
      } },
    },
  },
};

// A few loops recorded from the panel's own matrix effects.
const BAKED = { fireworks: { pack: 'celebrate', name: 'Fireworks', colors: [[255, 60, 60], [80, 160, 255], [255, 220, 80], [180, 80, 255]] }, starfield: { pack: 'loops', name: 'Starfield', colors: [[150, 180, 255], [255, 255, 255]] } };

function main() {
  const here = __dirname;
  const index = { version: 1, about: 'Picture packs for WLED Control Panel. Original pixel art, MIT licensed like the app.', packs: [] };
  for (const [pid, pack] of Object.entries(ART)) {
    fs.mkdirSync(path.join(here, pid), { recursive: true });
    const entry = { id: pid, name: pack.name, desc: pack.desc, author: 'WLED Control Panel', license: 'MIT', items: [] };
    for (const [iid, it] of Object.entries(pack.items)) {
      const frames = Array.from({ length: it.frames }, (_, f) => ({ ...out(it.draw(f)), ms: it.ms }));
      fs.writeFileSync(path.join(here, pid, iid + '.gif'), GIF.encode(S, S, frames));
      entry.items.push({ file: iid + '.gif', name: it.name, w: S, h: S, frames: it.frames });
    }
    for (const [fx, b] of Object.entries(BAKED)) {
      if (b.pack !== pid) continue;
      const frames = bake(fx, S, S, { colors: b.colors, intensity: 0.6, speed: 1 }, { seconds: 5, fps: 12 });
      fs.writeFileSync(path.join(here, pid, fx + '.gif'), GIF.encode(S, S, frames));
      entry.items.push({ file: fx + '.gif', name: b.name, w: S, h: S, frames: frames.length });
    }
    index.packs.push(entry);
  }
  fs.writeFileSync(path.join(here, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(index.packs.map(p => `${p.name}: ${p.items.length}`).join(', '));
}
if (require.main === module) main();
void EFFECTS;
