// LED styles: effect picks that suit the kind of lights a controller drives.
// Dense strips blend into a smooth line; permanent/soffit pucks, bullets and C9s are seen as separate dots,
// so they want bulb-by-bulb patterns and slower movement; fairy lights want soft twinkles; matrices want 2D.
// Effects are sent by name (fxName/palName); the server resolves them per controller, and picks a
// controller's firmware doesn't have are hidden.
(() => {
  const FAMILIES = {
    spaced: {
      label: 'Permanent / soffit, bullets and bulbs',
      why: 'These are seen from the street as separate dots about a foot apart, so patterns that give each bulb its own color, and slower movement, read best.',
      avoid: 'Fire 2012, Pacifica, Noise, Plasma and Lake are made for dense strips and tend to look random on spaced lights.',
      picks: [
        { name: 'Bulb by bulb (your 3 colors)', fx: ['Solid Pattern Tri'], sx: 0, ix: 0, pal: 'Colors Only', tip: 'Classic red / green / white style. Set the 3 colors on the Color tab.' },
        { name: 'Color blocks, 3 bulbs each', fx: ['Solid Pattern Tri'], sx: 0, ix: 64, pal: 'Colors Only' },
        { name: 'Every other bulb', fx: ['Solid'], sx: 128, ix: 128, spc: 1, tip: 'Accent look: half the bulbs lit in color 1.' },
        { name: 'Slow 3-color march', fx: ['Chase 3', 'Tri Chase'], sx: 30, ix: 0, pal: 'Colors Only' },
        { name: 'Marquee (theater chase)', fx: ['Theater', 'Theater Chase'], sx: 50, ix: 128, pal: 'Colors Only' },
        { name: 'Railway (alternating fade)', fx: ['Railway'], sx: 60, ix: 128, pal: 'Colors Only' },
        { name: 'Twinkling bulbs', fx: ['Twinklefox', 'Twinkle'], sx: 60, ix: 140, pal: 'Colors Only' },
        { name: 'Candle flicker per bulb', fx: ['Candle Multi', 'Candle'], sx: 90, ix: 200, pal: 'Colors Only' },
        { name: 'Glitter on a solid base', fx: ['Solid Glitter', 'Glitter'], sx: 128, ix: 40 },
        { name: 'Slow color wipe', fx: ['Wipe'], sx: 60, ix: 128, pal: 'Colors Only' },
        { name: 'Wide rolling rainbow', fx: ['Rainbow', 'Colorloop'], sx: 40, ix: 20, pal: 'Default', grp: 3, tip: 'Groups 3 bulbs per color step so the rainbow is wide enough to see.' },
        { name: 'Comet along the roofline', fx: ['Meteor', 'Meteor Smooth'], sx: 90, ix: 200 },
        { name: 'Halloween eyes', fx: ['Halloween Eyes'], sx: 128, ix: 128 },
        { name: 'Bounce scanner', fx: ['Scanner', 'Larson Scanner'], sx: 70, ix: 220 },
      ],
    },
    dense: {
      label: 'LED strip / COB (dense)',
      why: 'Dense strips blend into one smooth line, so gradients, fire, noise and fast comets look their best.',
      avoid: 'Bulb-by-bulb patterns look like a blur on dense strips. Use Segments > grouping if you want chunky blocks.',
      picks: [
        { name: 'Fire', fx: ['Fire 2012'], sx: 64, ix: 160, pal: 'Fire' },
        { name: 'Ocean (Pacifica)', fx: ['Pacifica'], sx: 100, ix: 128 },
        { name: 'Aurora', fx: ['Aurora'], sx: 24, ix: 128 },
        { name: 'Smooth comet', fx: ['Meteor Smooth', 'Meteor'], sx: 128, ix: 140 },
        { name: 'Color waves', fx: ['Colorwaves'], sx: 90, ix: 128 },
        { name: 'Lava noise', fx: ['Noise Pal', 'Fill Noise'], sx: 64, ix: 64, pal: 'Lava' },
        { name: 'Flowing palette', fx: ['Flow'], sx: 80, ix: 128 },
        { name: 'Plasma', fx: ['Plasma'], sx: 80, ix: 128 },
        { name: 'Lake shimmer', fx: ['Lake'], sx: 70, ix: 128 },
        { name: 'Dual scanner', fx: ['Scanner Dual'], sx: 140, ix: 128 },
        { name: 'Sinelon', fx: ['Sinelon'], sx: 90, ix: 128 },
        { name: 'Bouncing balls', fx: ['Bouncing Balls'], sx: 128, ix: 128 },
      ],
    },
    fairy: {
      label: 'Fairy / seed lights',
      why: 'Tiny, dim lights on thin wire. Soft twinkles and slow fades look magical; fast chases get lost.',
      avoid: 'Fast chases and strobes are hard to see on tiny fairy LEDs.',
      picks: [
        { name: 'Fairy twinkle', fx: ['Fairytwinkle', 'Fairy Twinkle'], sx: 60, ix: 128 },
        { name: 'Fairy fade', fx: ['Fairy'], sx: 70, ix: 128 },
        { name: 'Twinkle up', fx: ['Twinkleup'], sx: 90, ix: 128 },
        { name: 'Color twinkles', fx: ['Colortwinkles'], sx: 60, ix: 128 },
        { name: 'Slow breathe', fx: ['Breathe'], sx: 50, ix: 128 },
        { name: 'Candle glow', fx: ['Candle'], sx: 96, ix: 224 },
        { name: 'Gentle dissolve', fx: ['Dissolve'], sx: 40, ix: 128 },
      ],
    },
    matrix: {
      label: 'Matrix / panel (2D)',
      why: 'A grid of pixels can show 2D animations instead of one line.',
      avoid: '2D effects only show when the matrix is set up in WLED (Config > 2D Configuration).',
      picks: [
        { name: 'Metaballs', fx: ['Metaballs'], sx: 128, ix: 128 },
        { name: 'Polar lights', fx: ['Polar Lights'], sx: 128, ix: 128 },
        { name: 'Fire (2D)', fx: ['Firenoise'], sx: 128, ix: 128, pal: 'Fire' },
        { name: 'Digital rain', fx: ['Matrix'], sx: 128, ix: 128 },
        { name: 'Hypnotic', fx: ['Hiphotic'], sx: 128, ix: 128 },
        { name: 'Distortion waves', fx: ['Distortion Waves'], sx: 128, ix: 128 },
        { name: 'DNA', fx: ['DNA'], sx: 128, ix: 128 },
        { name: 'Soap bubbles', fx: ['Soap'], sx: 128, ix: 128 },
        { name: 'Octopus', fx: ['Octopus'], sx: 128, ix: 128 },
        { name: 'Game of Life', fx: ['Game Of Life'], sx: 128, ix: 128 },
        { name: 'Scrolling text (segment name)', fx: ['Scrolling Text'], sx: 128, ix: 128 },
      ],
    },
  };

  // Preview look (lib/hardware.js STYLES) -> family of picks.
  const FAMILY_OF = {
    'strip-5050': 'dense', 'strip-dense': 'dense', cob: 'dense', dot: 'dense',
    puck: 'spaced', bullet: 'spaced', bulb: 'spaced', square: 'spaced',
    fairy: 'fairy', matrix: 'matrix',
  };
  const familyOf = style => FAMILY_OF[style] || 'dense';

  const norm = n => String(n).replace(/^\*\s*/, '').replace(/@.*$/, '').trim().toLowerCase();

  // The style of whatever "Apply to" points at, from the controller's LED outputs.
  function currentStyle(P) {
    const S = P.S;
    if (S.ledStyleView?.key === `${S.cur.type}:${S.cur.id}`) return S.ledStyleView.style; // group: picked, not saved
    const ids = S.cur.type === 'device' ? [S.cur.id] : S.groups.find(g => g.id === S.cur.id)?.members || [];
    let outs = ids.flatMap(id => S.hw.get(id)?.outputs || []);
    if (S.cur.type === 'device' && S.cur.seg !== 'all') {
      const seg = (S.cur.full.state.seg || []).find(s => s.id === S.cur.seg);
      if (seg) { const o = outs.find(o => seg.start >= o.start && seg.start < o.start + o.len); if (o) outs = [o]; }
    }
    if (!outs.length) return S.cur.full.info?.leds?.matrix ? 'matrix' : null;
    const count = {};
    outs.forEach(o => { count[o.style] = (count[o.style] || 0) + (o.len || 1); });
    let best = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
    if (best === 'square' && S.cur.full.info?.leds?.matrix) best = 'matrix';
    return best;
  }

  // Outputs of this device that the "Apply to" target covers (for saving a new style).
  function targetOutputs(P) {
    const S = P.S, outs = S.hw.get(S.cur.id)?.outputs || [];
    if (S.cur.seg === 'all') return outs;
    const seg = (S.cur.full.state.seg || []).find(s => s.id === S.cur.seg);
    return seg ? outs.filter(o => seg.start < o.start + o.len && seg.stop > o.start) : outs;
  }

  function apply(P, pick) {
    const patch = { fxName: pick.fx, sx: pick.sx, ix: pick.ix, grp: pick.grp || 1, spc: pick.spc || 0 };
    if (pick.pal) patch.palName = pick.pal;
    P.send(P.segPatch(patch));
    P.toast(`${pick.name}${pick.tip ? ': ' + pick.tip : ''}`);
  }

  function render(P) {
    const box = document.getElementById('fxStyleBox');
    const S = P.S, el = P.el;
    if (!box || !S.cur) return;
    const style = currentStyle(P);
    const fam = FAMILIES[familyOf(style)];
    const have = new Set((S.cur.full.effects || []).map(norm));
    const picks = fam.picks.filter(p => !have.size || p.fx.some(n => have.has(norm(n))));
    const styles = S.hw.get(S.cur.type === 'device' ? S.cur.id : (S.groups.find(g => g.id === S.cur.id)?.members || [])[0])?.styles || {};

    const sel = el('select', { title: 'What kind of lights are these?' },
      ...Object.entries(styles).map(([k, v]) => el('option', { value: k }, v)));
    if (!Object.keys(styles).length) sel.append(el('option', { value: '' }, 'Reading LED setup...'));
    sel.value = style || '';
    sel.addEventListener('change', async () => {
      if (S.cur.type === 'device') {
        try { for (const o of targetOutputs(P)) await P.setLedStyle(S.cur.id, o, sel.value); }
        catch (e) { P.toast(e.message, true); }
      } else S.ledStyleView = { key: `${S.cur.type}:${S.cur.id}`, style: sel.value };
      render(P);
    });

    box.replaceChildren(
      el('div', { class: 'row wrap fxs-head' },
        el('span', { class: 'lbl' }, 'My lights are'), sel,
        el('span', { class: 'hint' }, S.cur.type === 'device' ? 'Saved for this controller (also sets the preview look).' : 'For this group only while open. Set each controller in its Device tab.')),
      el('div', { class: 'hint fxs-why' }, fam.why),
      el('div', { class: 'fxs-title' }, `Good for ${fam.label.toLowerCase()}`),
      picks.length
        ? el('div', { class: 'chips fxs-picks' }, ...picks.map(p => el('button', { title: [p.fx[0], p.tip].filter(Boolean).join(' · '), onclick: () => apply(P, p) }, p.name)))
        : el('div', { class: 'hint' }, 'This controller\'s firmware has none of these effects.'),
      el('div', { class: 'hint fxs-avoid' }, fam.avoid),
      el('div', { class: 'fxs-title' }, 'Fine-tune, or pick from all effects'));
  }

  window.PanelLedStyles = { FAMILIES, FAMILY_OF, familyOf, render };
})();
