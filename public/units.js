// Length units: feet or meters. Lengths are always saved in feet (layout, mapper, presets),
// and only converted when shown or typed, so switching back and forth never changes a
// saved size.
//
// The choice is saved per browser ("wledpanel.units"): "auto" uses feet when the panel is
// in English on a US/Canadian (or region-less) device, and meters everywhere else.
(() => {
  const KEY = 'wledpanel.units';
  const M_PER_FT = 0.3048;
  const FEET_REGIONS = new Set(['US', 'CA', 'LR', 'MM']);
  const pref = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } };

  function autoUnit() {
    const lang = window.I18N?.lang || 'en';
    if (lang !== 'en') return 'm';
    const dev = String((navigator.languages && navigator.languages[0]) || navigator.language || 'en-US');
    const [base, region] = dev.split('-');
    if (base.toLowerCase() !== 'en' || !region) return 'ft';
    return FEET_REGIONS.has(region.toUpperCase()) ? 'ft' : 'm';
  }
  const unit = () => { const p = pref(); return p === 'ft' || p === 'm' ? p : autoUnit(); };
  const metric = () => unit() === 'm';
  const round = (x, d = 2) => { const k = 10 ** d; return Math.round(x * k) / k; };

  window.Units = {
    get unit() { return unit(); },
    get metric() { return metric(); },
    get pref() { return pref(); },
    // Short label: "ft" or "m".
    get short() { return metric() ? 'm' : 'ft'; },
    // Saved feet -> the number to show.
    show: ft => (metric() ? Number(ft) * M_PER_FT : Number(ft)),
    // A typed number -> feet to save.
    toFeet: x => (metric() ? Number(x) / M_PER_FT : Number(x)),
    // "LEDs per foot" -> per shown unit, and back.
    perShow: perFt => (metric() ? Number(perFt) / M_PER_FT : Number(perFt)),
    perToFeet: x => (metric() ? Number(x) * M_PER_FT : Number(x)),
    // Spinner steps that feel natural in each unit (0.5 ft -> 0.1 m, 1 ft -> 0.25 m, 5 ft -> 1 m).
    step: ftStep => (!metric() ? ftStep : ({ 0.5: 0.1, 1: 0.25, 5: 1 })[ftStep] ?? round(ftStep * M_PER_FT, 2)),
    // Shown text with the unit: "12.5 ft" / "3.81 m".
    fmt: (ft, digits = 1) => `${round(window.Units.show(ft), metric() ? Math.max(digits, 2) : digits)} ${metric() ? 'm' : 'ft'}`,
    // Snap a saved feet value to ½ ft, or to 10 cm in meters.
    snap: ft => (metric() ? Math.round((ft * M_PER_FT) / 0.1) * 0.1 / M_PER_FT : Math.round(ft * 2) / 2),
    round,
    set: u => {
      try { localStorage.setItem(KEY, u); } catch {}
      window.dispatchEvent(new CustomEvent('unitschange', { detail: unit() }));
    },
  };

  // The units menu in "Look and feel".
  const init = () => {
    const sel = document.getElementById('unitSel');
    if (!sel) return;
    sel.value = pref();
    sel.addEventListener('change', () => window.Units.set(sel.value));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
