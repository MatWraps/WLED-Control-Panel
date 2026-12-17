// Sweet Home 3D import (public/sh3d.js): reading the zip, levels to floors, rooms, walls-only plans.
'use strict';
const assert = require('assert');
const zlib = require('zlib');
const S = require('../public/sh3d.js');
const R = require('../public/rooms.js');

// A tiny zip writer (stored or deflated entries), enough to build test .sh3d files.
function crc32(buf) { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function zip(entries) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, text, deflate] of entries) {
    const raw = Buffer.from(text), data = deflate ? zlib.deflateRawSync(raw) : raw, nm = Buffer.from(name), crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, data); centrals.push(ch, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const run = buf => S.importSh3d(async (o, l) => new Uint8Array(buf.subarray(o, o + l)), buf.length, async b => new Uint8Array(zlib.inflateRawSync(b)));

const HOME = `<?xml version='1.0'?>
<home version='7000' name='My house.sh3d' wallHeight='250'>
  <level id='level0' name='Basement' elevation='-250' floorThickness='12' height='230' elevationIndex='0'/>
  <level id='level1' name='Main floor' elevation='0' floorThickness='12' height='274.32' elevationIndex='0'/>
  <level id='level1b' name='Mezzanine' elevation='0' floorThickness='12' height='274.32' elevationIndex='1'/>
  <level id='level2' name='Upstairs' elevation='290' floorThickness='12' height='243.84'/>
  <pieceOfFurniture name='Sofa &lt;3' x='10' y='10' width='1' depth='1' height='1'/>
  <wall id='w1' level='level1' xStart='0' yStart='0' xEnd='914.4' yEnd='0' thickness='10'/>
  <room id='r1' level='level1' name='Kitchen &amp; dining' areaVisible='true'><point x='0' y='0'/><point x='365.76' y='0'/><point x='365.76' y='304.8'/><point x='0' y='304.8'/></room>
  <room id='r2' level='level1' name='Living room'><point x='365.76' y='0'/><point x='914.4' y='0'/><point x='914.4' y='609.6'/><point x='609.6' y='609.6'/><point x='609.6' y='304.8'/><point x='365.76' y='304.8'/></room>
  <room id='r3' level='level2' name='Bedroom'><point x='0' y='0'/><point x='426.72' y='0'/><point x='426.72' y='365.76'/><point x='0' y='365.76'/></room>
  <room id='r4' level='level1b'><point x='0' y='400'/><point x='100' y='400'/><point x='100' y='500'/></room>
  <room id='r5' level='level2' name='Tiny'><point x='0' y='0'/><point x='1' y='0'/></room>
</home>`;

(async () => {
  const sh = zip([['Home', 'binary java stuff', true], ['Content.digests', 'x', false], ['Home.xml', HOME, true]]);
  const got = await run(sh);
  // Floors: basement at 0, main + mezzanine merged, upstairs; heights in feet
  assert.deepStrictEqual(got.floors.map(f => f.name), ['Main floor', 'Upstairs'], 'only floors with rooms, mezzanine merged into main');
  const main = got.floors[0], up = got.floors[1];
  assert.strictEqual(main.y, 0, 'the lowest floor with rooms sits at 0 (the empty basement level is left out)');
  assert.ok(Math.abs(up.y - 290 / 30.48) < 0.02);
  assert.ok(Math.abs(main.h - 9) < 0.01, '274.32 cm = 9 ft ceiling');
  assert.ok(main.id.startsWith('sh-') && /^[\w-]+$/.test(main.id), 'floor ids are safe for floor-plan pictures');
  // Rooms: names decoded, a rectangle is an ordinary room, an L shape keeps its outline, a 2-point "room" is skipped
  assert.strictEqual(got.rooms.length, 4);
  const k = got.rooms.find(r => r.name === 'Kitchen & dining');
  assert.ok(k && k.w === 12 && k.d === 10 && !k.pts, 'rectangles become normal rooms: ' + JSON.stringify(k));
  const lr = got.rooms.find(r => r.name === 'Living room');
  assert.strictEqual(lr.pts.length, 6);
  assert.strictEqual(got.rooms.find(r => !['Kitchen & dining', 'Living room', 'Bedroom'].includes(r.name)).name, 'Room 4', 'unnamed rooms get a name');
  assert.strictEqual(got.rooms.find(r => r.name === 'Room 4').floor, main.id, 'mezzanine rooms are on the main floor');
  assert.strictEqual(got.rooms.find(r => r.name === 'Bedroom').floor, up.id);
  // Centered on the plan: the plan spans 0..30 ft wide, so x runs -15..15
  const L = { floors: got.floors, rooms: got.rooms };
  const xs = got.rooms.flatMap(r => R.outline(r).map(p => p.x));
  assert.ok(Math.abs(Math.min(...xs) + 15) < 0.02 && Math.abs(Math.max(...xs) - 15) < 0.02, JSON.stringify([Math.min(...xs), Math.max(...xs)]));
  // The imported rooms work with the indoor tools: the L-shaped room's cove goes around all 6 walls
  const cove = R.spot(L, lr, 'ceiling');
  assert.strictEqual(cove.mid.length, 5);
  assert.ok(Math.abs(cove.a.y - (main.y + 9 - 0.25)) < 0.02);
  assert.strictEqual(R.roomAt(L, { x: -10, y: main.y + 4, z: -2 }).name, 'Kitchen & dining');
  // A basement with rooms becomes the bottom floor, and the main floor sits above it
  const withBase = HOME.replace("level='level2' name='Tiny'", "level='level0' name='Rec room'").replace("<point x='0' y='0'/><point x='1' y='0'/></room>", "<point x='0' y='0'/><point x='300' y='0'/><point x='300' y='300'/></room>");
  const bf = (await run(zip([['Home.xml', withBase, true]]))).floors;
  assert.deepStrictEqual(bf.map(f => f.name), ['Basement', 'Main floor', 'Upstairs']);
  assert.ok(bf[0].y === 0 && Math.abs(bf[1].y - 250 / 30.48) < 0.02);
  // Uncompressed Home.xml works too
  assert.strictEqual((await run(zip([['Home.xml', HOME, false]]))).rooms.length, 4);

  // Walls only: one room per floor around its walls
  const walls = `<home wallHeight='240'><wall id='a' xStart='0' yStart='0' xEnd='600' yEnd='0' thickness='10'/><wall id='b' xStart='600' yStart='0' xEnd='600' yEnd='450' thickness='10'/></home>`;
  const w = await run(zip([['Home.xml', walls, true]]));
  assert.ok(w.fromWalls);
  assert.strictEqual(w.rooms.length, 1);
  assert.strictEqual(w.floors.length, 1);
  assert.ok(Math.abs(w.rooms[0].w - 600 / 30.48) < 0.02 && Math.abs(w.floors[0].h - 240 / 30.48) < 0.02);

  // Clear messages for files we can't use
  await assert.rejects(run(zip([['Home', 'old', true]])), /old Sweet Home 3D/);
  await assert.rejects(run(Buffer.from('not a zip at all, just some text that is long enough')), /not a zip/);
  await assert.rejects(run(zip([['Home.xml', '<home></home>', true]])), /No rooms or walls/);
  console.log('sh3d ok');
})().catch(e => { console.error(e); process.exit(1); });
