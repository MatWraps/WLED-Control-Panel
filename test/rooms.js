// Indoor layouts (public/rooms.js): floors, rooms, one-click spots and the indoor show views.
'use strict';
const assert = require('assert');
const R = require('../public/rooms.js');
const { ledPositions, pathLength } = require('../public/shapes.js');

const L = {
  place: 'inside',
  floors: [{ id: 'up', name: 'Upstairs', y: 9, h: 8 }, { id: 'f1', name: 'Ground floor', y: 0, h: 8 }],
  rooms: [
    { id: 'k', name: 'Kitchen', floor: 'f1', x: 0, z: 0, w: 12, d: 10 },
    { id: 'b', name: 'Bedroom', floor: 'up', x: 0, z: 0, w: 14, d: 12, h: 9 },
    { id: 'p', name: 'Den', floor: 'f1', pts: [[20, -5], [30, -5], [30, 5], [20, 5]] },
  ],
};
const near = (a, b, e = 0.06) => Math.abs(a - b) <= e;

// Floors sort by level; things belong to the floor below them.
assert.deepStrictEqual(R.floorsOf(L).map(f => f.id), ['f1', 'up']);
assert.strictEqual(R.floorAt(L, 3).id, 'f1');
assert.strictEqual(R.floorAt(L, 8.7).id, 'up', 'half a foot of slack for things sitting on a floor');
assert.strictEqual(R.floorAt(L, 15).id, 'up');
assert.strictEqual(R.floorsOf({}).length, 1, 'a layout with no floors has one');
assert.strictEqual(R.ceilingOf(L, L.rooms[1]), 9);
assert.strictEqual(R.ceilingOf(L, L.rooms[0]), 8);

// Which room a point is in, per floor; polygon rooms work too.
assert.strictEqual(R.roomAt(L, { x: 1, y: 7, z: 1 }).id, 'k');
assert.strictEqual(R.roomAt(L, { x: 1, y: 16, z: 1 }).id, 'b');
assert.strictEqual(R.roomAt(L, { x: 6.8, y: 7, z: 0 }).id, 'k', 'lights just outside a wall still count');
assert.strictEqual(R.roomAt(L, { x: 25, y: 2, z: 0 }).id, 'p');
assert.strictEqual(R.roomAt(L, { x: 60, y: 2, z: 0 }), null);

// Around the ceiling: a closed loop just inside the walls, just under the ceiling.
const cove = R.spot(L, L.rooms[0], 'ceiling');
const all = [cove.a, ...cove.mid, cove.b];
assert.ok(all.every(p => near(p.y, 7.75)), 'cove sits under the ceiling');
assert.ok(all.every(p => Math.abs(p.x) <= 5.76 && Math.abs(p.z) <= 4.76), 'cove is inside the walls');
assert.ok(near(pathLength({ shape: 'line', ...cove }), 2 * (11.5 + 9.5), 0.1), 'runs all the way round');
const upCove = R.spot(L, L.rooms[1], 'ceiling');
assert.ok(near(upCove.a.y, 9 + 9 - 0.25), 'upstairs cove is at the upstairs ceiling');
const polyCove = R.spot(L, L.rooms[2], 'floor');
assert.strictEqual(polyCove.mid.length, 3);
assert.ok(near(polyCove.a.y, 0.3));

// Wall spots: under the cabinets, behind the TV, up the stairs.
const cab = R.spot(L, L.rooms[0], 'cabinets', 'back');
assert.ok(near(cab.a.y, 4.5) && near(cab.a.z, -4) && near(cab.b.z, -4), 'along the back wall, a foot into the room');
assert.ok(cab.a.x < cab.b.x);
const tv = R.spot(L, L.rooms[0], 'tv', 'left');
assert.ok([tv.a, ...tv.mid, tv.b].every(p => near(p.x, -5.7)), 'TV frame is on the left wall');
const st = R.spot(L, L.rooms[0], 'stairs', 'right');
assert.ok(near(st.a.y, 0.3) && near(st.b.y, 9.3), 'stairs climb to the next floor');
assert.strictEqual(R.spot(L, L.rooms[0], 'nope'), null);

// Names suggest a room and a spot.
assert.strictEqual(R.guessSpot('Kitchen cabinets'), 'cabinets');
assert.strictEqual(R.guessSpot('Bedroom cove'), 'ceiling');
assert.strictEqual(R.guessSpot('Behind TV'), 'tv');
assert.strictEqual(R.guessSpot('Roofline'), null);
assert.strictEqual(R.guessRoom(L, 'Bedroom cove').id, 'b');
assert.strictEqual(R.guessRoom(L, 'Garage'), null);

// Show views. Outdoor views aren't handled here.
assert.strictEqual(R.mapUV('front', L, [{ x: 0, y: 0, z: 0 }]), null);
// Around the room: one loop of a cove goes once around (u covers 0..1), all near the top (v ~ 0).
const coveIt = { shape: 'line', ...cove };
const pts = ledPositions(coveIt, 200);
const uv = R.mapUV('around', L, pts);
const us = uv.map(q => q[0]);
assert.ok(Math.min(...us) < 0.03 && Math.max(...us) > 0.97, 'u goes all the way around');
assert.ok(uv.every(q => q[1] < 0.1), 'a ceiling cove is at the top of the wall');
// Going along the run, u keeps going the same way (one wrap at most).
let wraps = 0; for (let i = 1; i < us.length; i++) if (Math.abs(us[i] - us[i - 1]) > 0.5) wraps++;
assert.ok(wraps <= 1, 'u moves steadily around the room');
// Floor by floor: upstairs and downstairs land side by side, not on top of each other.
const two = [...ledPositions(coveIt, 50), ...ledPositions({ shape: 'line', ...upCove }, 50)];
const fu = R.mapUV('floors', L, two);
const down = fu.slice(0, 50).map(q => q[0]), up = fu.slice(50).map(q => q[0]);
assert.ok(Math.max(...down) < Math.min(...up), 'ground floor on the left, upstairs on the right');
assert.ok(fu.every(([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1));

console.log('rooms ok');
