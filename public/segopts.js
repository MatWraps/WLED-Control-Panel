// Segment options (WLED's per-segment settings) and Scrolling Text controls.
//
// - Segments tab: every segment row gets a folded "Options" section with grouping, spacing, offset, reverse,
//   mirror, freeze and, on 2D matrices, the 2D settings. Each option has a one-line explanation.
// - Effects tab: when the selected effect is Scrolling Text, a small box sets the message and its direction.
//
// All of this only changes effects the controller runs itself (native). Streamed pictures (a streamed Big show,
// Create, Map lights, xLights, FPP) are written straight to the LEDs by WLED and skip segment options.
(() => {
  const P = () => window.PanelApp;
  const open = new Set(); // segment ids whose Options section is unfolded (kept across re-renders)

  // 1D options every WLED segment has, and their defaults.
  const BASE = { grp: 1, spc: 0, of: 0, rev: false, mi: false, frz: false };
  // 2D-only options (only in the JSON of a 2D segment).
  const TWO_D = { rY: false, mY: false, tp: false, m12: 0 };
  const M12 = ['Pixels', 'Bar', 'Arc', 'Corner'];

  const is2D = (P, s) => s.startY !== undefined && s.stopY !== undefined && (s.stopY - s.startY > 1 || !!P.S.cur.full.info?.leds?.matrix);

  // Short text of what's changed from the defaults, shown on the folded summary.
  function summary(s, twoD) {
    const out = [];
    if ((s.grp ?? 1) > 1) out.push(`grouping ${s.grp}`);
    if ((s.spc ?? 0) > 0) out.push(`spacing ${s.spc}`);
    if (s.of) out.push(`offset ${s.of}`);
    if (s.rev) out.push(twoD ? 'reversed X' : 'reversed');
    if (s.mi) out.push(twoD ? 'mirrored X' : 'mirrored');
    if (twoD && s.rY) out.push('reversed Y');
    if (twoD && s.mY) out.push('mirrored Y');
    if (twoD && s.tp) out.push('transposed');
    if (twoD && s.m12) out.push(`1D as ${String(M12[s.m12] || s.m12).toLowerCase()}`);
    if (s.frz) out.push('frozen');
    return out.join(' · ');
  }

  function check(label, on, hint, onChange) {
    const cb = P().el('input', { type: 'checkbox' });
    cb.checked = !!on;
    cb.addEventListener('change', () => onChange(cb.checked));
    return P().el('label', { class: 'so-opt' }, P().el('span', { class: 'so-top' }, cb, P().el('b', {}, label)), P().el('span', { class: 'so-why' }, hint));
  }

  function number(label, value, min, max, hint, onChange) {
    const inp = P().el('input', { type: 'number', class: 'num', min, max, step: 1, value });
    inp.addEventListener('change', () => {
      const v = Math.round(Number(inp.value));
      if (!Number.isFinite(v)) return;
      const c = Math.max(min, Math.min(max, v));
      inp.value = c;
      onChange(c);
    });
    return P().el('label', { class: 'so-opt' }, P().el('span', { class: 'so-top' }, P().el('b', {}, label), inp), P().el('span', { class: 'so-why' }, hint));
  }

  /** The folded Options section for one segment row in the Segments tab. */
  function options(s) {
    const { el, send, S } = P();
    const set = patch => send({ seg: { id: s.id, ...patch } });
    const twoD = is2D(P(), s);
    const len = Math.max(1, (s.len ?? (s.stop - s.start)) || 1);
    const sum = summary(s, twoD);
    const det = el('details', { class: 'so' });
    if (open.has(s.id)) det.open = true;
    det.addEventListener('toggle', () => { if (det.open) open.add(s.id); else open.delete(s.id); });

    const body = [
      el('div', { class: 'so-grid' },
        number('Grouping', s.grp ?? 1, 1, 255, 'Light this many LEDs together as one pixel. 3 makes every step of the effect 3 LEDs wide.', v => set({ grp: v })),
        number('Spacing', s.spc ?? 0, 0, 255, 'Leave this many LEDs dark after each group. 1 lights every other LED.', v => set({ spc: v })),
        number('Offset', s.of ?? 0, -len + 1, len - 1, 'Slide where the effect starts along the segment, in pixels. It wraps around the end.', v => set({ of: v })),
      ),
      el('div', { class: 'so-grid' },
        check(twoD ? 'Reverse X' : 'Reverse', s.rev, twoD ? 'Flip the picture left to right.' : 'Run the effect from the other end.', v => set({ rev: v })),
        check(twoD ? 'Mirror X' : 'Mirror', s.mi, twoD ? 'Show the left half again, flipped, on the right.' : 'Play the effect on the first half and copy it, flipped, onto the second half. Great for arches and centered rooflines.', v => set({ mi: v })),
        check('Freeze', s.frz, 'Pause the effect on its current frame. The segment keeps showing that frame until you turn this off.', v => set({ frz: v })),
      ),
    ];
    if (twoD) {
      const rows = S.cur.full.info?.leds?.matrix?.h;
      const m12 = el('select', {}, ...M12.map((n, i) => el('option', { value: i }, n)));
      m12.value = String(s.m12 ?? 0);
      m12.addEventListener('change', () => set({ m12: Number(m12.value) }));
      const y0 = el('input', { type: 'number', class: 'num', min: 0, max: rows || 255, value: s.startY });
      const y1 = el('input', { type: 'number', class: 'num', min: 1, max: rows || 255, value: s.stopY });
      const rowsCommit = () => set({ startY: Number(y0.value), stopY: Number(y1.value) });
      y0.addEventListener('change', rowsCommit); y1.addEventListener('change', rowsCommit);
      body.push(
        el('div', { class: 'so-title' }, 'Matrix (2D)'),
        el('div', { class: 'range so-rows' }, 'Rows', y0, 'to', y1, el('span', { class: 'hint' }, 'Columns are the LED range above.')),
        el('div', { class: 'so-grid' },
          check('Reverse Y', s.rY, 'Flip the picture top to bottom.', v => set({ rY: v })),
          check('Mirror Y', s.mY, 'Show the top half again, flipped, on the bottom.', v => set({ mY: v })),
          check('Transpose', s.tp, 'Swap rows and columns, so the picture turns on its side.', v => set({ tp: v })),
          el('label', { class: 'so-opt' }, el('span', { class: 'so-top' }, el('b', {}, '1D effects'), m12), el('span', { class: 'so-why' }, 'How a 1D effect (like Chase) fills the matrix: Pixels follows the wiring, Bar fills each column, Arc draws rings and Corner draws squares from a corner.')),
        ),
      );
    }
    const reset = { ...BASE, ...(twoD ? TWO_D : {}) };
    body.push(
      el('div', { class: 'hint so-note' }, 'These change effects the controller runs itself (⚡ native). Streamed pictures (a streamed Big show, Create, xLights, Falcon Player) are sent LED by LED and ignore them, and the house layout always uses the real LEDs.'),
      el('div', { class: 'row' }, el('button', { class: 'btn ghost xs', onclick: () => set(reset) }, 'Reset options')));

    det.append(el('summary', {}, 'Options', sum ? el('span', { class: 'so-sum' }, sum) : el('span', { class: 'so-sum dim' }, 'grouping, spacing, reverse, mirror…')), ...body);
    return det;
  }

  // ---------- Scrolling Text ----------
  // WLED's Scrolling Text shows the segment's name and scrolls right to left. Its own "Reverse" box (o3) turns that
  // around. Up and down come from the segment's 2D settings: transpose turns the picture on its side, and the effect's
  // "Rotate" slider (c3) turns each letter back upright. WLED 0.14/0.15 and the newer font engine (0.16+) turn letters
  // differently, so the settings depend on the firmware version.
  const DIRS = [
    { k: 'left', label: '← Right to left' },
    { k: 'right', label: '→ Left to right' },
    { k: 'up', label: '↑ Bottom to top' },
    { k: 'down', label: '↓ Top to bottom' },
  ];
  // c3 values that WLED maps (0..31 -> -2..2) to each letter turn.
  const ROT = { '-2': 0, '-1': 12, 0: 16, 1: 27, 2: 31 };
  const rotOf = c3 => Math.floor(((c3 ?? 16) * 4) / 31) - 2;
  const newFonts = ver => { const m = /^(\d+)\.(\d+)/.exec(ver || ''); return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 16); };

  function dirPatch(k, ver) {
    const vertical = k === 'up' || k === 'down';
    const p = { o3: k === 'right' || k === 'down', rev: false, mi: false, mY: false, tp: vertical, rY: false, c3: ROT[0] };
    if (vertical) {
      if (newFonts(ver)) p.c3 = ROT[-1]; // 0.16+: transpose + letter flip = upright letters
      else { p.rY = true; p.c3 = ROT[1]; } // 0.14/0.15: transpose + reverse Y + letter turn = upright letters
    }
    return p;
  }
  function dirOf(s, ver) {
    if (s.tp) return s.o3 ? 'down' : 'up';
    return s.o3 ? 'right' : 'left';
  }

  const isText = (P, seg) => /^scrolling text/i.test(String(P.S.cur.full.effects?.[seg.fx] ?? '').replace(/@.*$/, ''));

  /** The Scrolling Text box in the Effects tab (hidden for other effects). */
  function renderText() {
    const box = document.getElementById('fxTextBox');
    const app = P();
    if (!box || !app?.S.cur) return;
    const segs = app.S.cur.full.state.seg || [];
    const seg = (app.S.cur.seg === 'all' ? segs[0] : segs.find(s => s.id === app.S.cur.seg)) || segs[0];
    const show = !!seg && isText(app, seg);
    box.classList.toggle('hidden', !show);
    const a = document.activeElement;
    if (!show || (box.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName))) return; // don't redraw while typing
    const { el, send, segPatch, S } = app;
    const ver = S.cur.full.info?.ver;
    const cur = dirOf(seg, ver);
    const msg = el('input', { type: 'text', class: 'search', maxlength: 64, value: seg.n || '', placeholder: 'Empty shows the date and time' });
    msg.addEventListener('change', () => send(segPatch({ n: msg.value })));
    const turn = el('select', { title: 'Turn each letter, if they come out sideways or upside down' },
      el('option', { value: 0 }, 'Upright'), el('option', { value: -1 }, 'Turned one way'), el('option', { value: 1 }, 'Turned the other way'), el('option', { value: 2 }, 'Upside down'));
    turn.value = String(Math.abs(rotOf(seg.c3)) === 2 ? 2 : rotOf(seg.c3));
    turn.addEventListener('change', () => send(segPatch({ c3: ROT[turn.value] })));
    box.replaceChildren(
      el('div', { class: 'fxs-title' }, 'Scrolling text'),
      el('div', { class: 'row wrap' }, el('span', { class: 'lbl' }, 'Message'), msg),
      el('div', { class: 'hint' }, 'The text is the segment\'s name. Try #TIME, #DATE or #HHMM for a clock.'),
      el('div', { class: 'row wrap' }, el('span', { class: 'lbl' }, 'Direction'),
        el('div', { class: 'seg-toggle so-dirs' }, ...DIRS.map(d => el('button', { class: d.k === cur ? 'active' : '', onclick: () => { send(segPatch(dirPatch(d.k, ver))); } }, d.label)))),
      el('div', { class: 'row wrap' }, el('span', { class: 'lbl' }, 'Letters'), turn,
        el('span', { class: 'hint' }, 'Up and down need a 2D matrix. If the letters come out sideways or upside down, change this.')),
    );
  }

  window.PanelSegOpts = { options, renderText, dirPatch, summary };
})();
