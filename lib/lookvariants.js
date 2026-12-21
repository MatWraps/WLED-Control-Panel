// Per-controller parts of a look (see public/lookseg.js):
//  - seg.puck: the version for permanent/soffit pucks, bullets and bulbs. Used when the controller's LED style
//    (Device tab) is one of those; dropped otherwise.
//  - seg.dir: 'ltr' | 'rtl' | 'out'. Turned into WLED reverse/mirror *relative to the segment's own setting*, so a strip
//    the user reversed because it is wired backwards keeps working. We remember what we set (dev.segDir[id].set): if the
//    segment still shows that, its own setting is the one saved before; if not, someone changed it, and that is the new one.
const SPACED = new Set(['puck', 'bullet', 'bulb', 'square']);
const isSpaced = dev => Object.values(dev.ledStyle || {}).some(s => SPACED.has(s));

function mapSegs(state, fn) {
  if (!state || !state.seg) return state;
  return { ...state, seg: Array.isArray(state.seg) ? state.seg.map(fn) : fn(state.seg) };
}

/** Keeps the puck version on spaced lights, the main one everywhere else. */
function pickVariant(dev, state) {
  const spaced = isSpaced(dev);
  return mapSegs(state, s => {
    if (!s || typeof s !== 'object' || !('puck' in s)) return s;
    const { puck, ...rest } = s;
    return spaced && puck && typeof puck === 'object' ? { ...rest, ...puck } : rest;
  });
}

function wanted(dir, base) {
  if (dir === 'rtl') return { rev: !base.rev, mi: base.mi };
  if (dir === 'out') return { rev: !base.rev, mi: true };
  return { rev: base.rev, mi: base.mi };
}

/**
 * Replaces seg.dir with rev/mi. getState() reads the controller's current state (only called when needed).
 * Returns { state, changed } (changed: dev.segDir was updated and should be saved).
 */
async function applyDirection(dev, state, getState) {
  const segs = !state?.seg ? [] : Array.isArray(state.seg) ? state.seg : [state.seg];
  if (!segs.some(s => s && s.dir !== undefined)) return { state, changed: false };
  let cur = null;
  try { cur = (await getState())?.seg || null; } catch { /* offline: send without direction */ }
  dev.segDir ||= {};
  let changed = false;
  const out = mapSegs(state, s => {
    if (!s || s.dir === undefined) return s;
    const { dir, ...rest } = s;
    if (!cur || rest.rev !== undefined || rest.mi !== undefined) return rest; // an explicit reverse/mirror wins
    const id = rest.id ?? 0;
    const now = cur.find(x => x.id === id);
    if (!now) return rest;
    const nowRM = { rev: !!now.rev, mi: !!now.mi };
    const mem = dev.segDir[id];
    const base = mem && mem.set.rev === nowRM.rev && mem.set.mi === nowRM.mi ? mem.base : nowRM;
    const set = wanted(dir, base);
    if (!mem || mem.base.rev !== base.rev || mem.base.mi !== base.mi || mem.set.rev !== set.rev || mem.set.mi !== set.mi) {
      dev.segDir[id] = { base, set };
      changed = true;
    }
    return set.rev === nowRM.rev && set.mi === nowRM.mi ? rest : { ...rest, ...set };
  });
  return { state: out, changed };
}

module.exports = { isSpaced, pickVariant, applyDirection, SPACED };
