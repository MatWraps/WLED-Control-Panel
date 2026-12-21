// A theme's look as a WLED segment change. Shared by the browser (themes, scenes, setup) and the server (Home Assistant).
//   look.order: which theme colors go in WLED's three color slots, e.g. [0, null, 2] (null = off/black). Default: the first three.
//   look.dir:   'ltr' (left to right, as wired), 'rtl' (right to left) or 'out' (from the middle out). The server turns it into
//               WLED's reverse/mirror relative to how the segment was set up, so a strip wired backwards stays fixed.
//   look.puck:  a version for permanent/soffit pucks, bullets and bulbs ({ fx, sx, ix, pal, order }). The server uses it on
//               controllers whose LED style is one of those; everyone else gets the main version.
(function (root) {
  const BLACK = [0, 0, 0];
  function colorsFor(t, order) {
    if (!Array.isArray(order)) return t.colors.slice(0, 3);
    return order.map(i => (i == null ? BLACK : t.colors[i] || t.colors[0]));
  }
  function segFor(t, look, opts = {}) {
    const seg = { col: colorsFor(t, look.order), fxName: look.fx, palName: look.pal || 'Colors Only', sx: look.sx, ix: look.ix };
    const dir = opts.dir || look.dir;
    seg.dir = ['ltr', 'rtl', 'out'].includes(dir) ? dir : 'ltr';
    if (look.puck) {
      const p = look.puck;
      seg.puck = { fxName: p.fx || look.fx, palName: p.pal || seg.palName, sx: p.sx ?? look.sx, ix: p.ix ?? look.ix };
      if (p.order) seg.puck.col = colorsFor(t, p.order);
    }
    return seg;
  }
  const api = { segFor, colorsFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LookSeg = api;
})(typeof window !== 'undefined' ? window : globalThis);
