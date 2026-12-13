// "Which controllers changed, which didn't": after an action that touches several controllers at once (a group,
// quick actions, a scene, a Big show, a scan), list the ones that failed with the reason, and offer
// "Retry failed", which tries again on just those. When everything worked it's a normal short message.
//
//   PanelResults.show({ key, title, results, retry, okText, failText })
//     results: [{ id, name, ok, error?, waiting? }] from the server
//     retry:   async ids => results for those ids (left out = no Retry button)
//     key:     the same key updates the card in place (a slider drag doesn't stack cards)
(() => {
  const el = (...a) => window.PanelApp.el(...a);
  const toast = (m, e) => window.PanelApp.toast(m, e);
  let card = null; // { key, title, results, retry, node, busy }

  const failedOf = rs => rs.filter(r => !r.ok);

  function close() {
    if (!card) return;
    card.node.remove();
    card = null;
  }

  function show({ key, title, results, retry, okText, failText }) {
    const rs = (results || []).filter(r => r && r.id);
    const bad = failedOf(rs);
    if (!bad.length) {
      if (card && card.key === key) close(); // the problem went away (e.g. a later slider move reached everyone)
      if (okText) toast(okText);
      return;
    }
    if (card && card.key !== key) close();
    card = { ...(card || {}), key, title, results: rs, retry, failText, busy: false };
    render();
  }

  function render() {
    const c = card;
    const ok = c.results.filter(r => r.ok && !r.waiting && !r.skipped), skipped = c.results.filter(r => r.skipped), waiting = c.results.filter(r => r.waiting), bad = failedOf(c.results);
    const summary = [
      ok.length ? el('span', { class: 'rs-ok' }, `✓ ${ok.length} changed`) : null,
      bad.length ? el('span', { class: 'rs-bad' }, `✕ ${bad.length} didn't change`) : null,
      waiting.length ? el('span', { class: 'rs-wait' }, `⏸ ${waiting.length} waiting for another app`) : null,
      skipped.length ? el('span', { class: 'rs-wait', title: skipped[0].note || '' }, `– ${skipped.length} left alone (no such WLED preset)`) : null,
    ];
    const node = el('div', { class: 'rs-card', role: 'alert', 'aria-live': 'assertive' },
      el('div', { class: 'rs-head' },
        el('strong', { class: 'rs-title' }, c.title || 'Some controllers did not change'),
        el('button', { class: 'icon-btn rs-x', title: 'Close', 'aria-label': 'Close', onclick: close }, '×')),
      el('div', { class: 'rs-sum' }, summary),
      el('ul', { class: 'rs-list' }, bad.map(r => el('li', { class: 'rs-bad-row', title: r.detail || '' },
        el('div', { class: 'rs-name' }, r.name || r.id), el('div', { class: 'rs-why' }, r.error || 'Did not answer.')))),
      ok.length ? el('div', { class: 'rs-done' }, el('span', {}, 'Changed:'), ' ', el('span', { class: 'rs-names' }, ok.map(r => r.name || r.id).join(', '))) : null,
      el('div', { class: 'rs-hint' }, c.failText || 'Check that these controllers have power and are on Wi-Fi, then try again.'),
      el('div', { class: 'rs-actions' },
        c.retry ? el('button', { class: 'btn primary xs rs-retry', disabled: c.busy, onclick: retryFailed }, c.busy ? 'Retrying...' : `↻ Retry ${bad.length} failed`) : null,
        el('button', { class: 'btn ghost xs', onclick: close }, 'Dismiss')));
    if (c.node) c.node.replaceWith(node); else document.body.append(node);
    c.node = node;
  }

  async function retryFailed() {
    const c = card;
    if (!c || c.busy || !c.retry) return;
    const ids = failedOf(c.results).map(r => r.id);
    c.busy = true; render();
    let again = [];
    try { again = (await c.retry(ids)) || []; }
    catch (e) { if (card === c) { c.busy = false; render(); } return toast(e.message, true); }
    if (card !== c) return; // closed or replaced meanwhile
    const by = new Map(again.map(r => [r.id, r]));
    c.results = c.results.map(r => by.get(r.id) || r);
    c.busy = false;
    const still = failedOf(c.results).length;
    if (!still) { close(); toast(c.results.length === 1 ? 'The controller changed' : `All ${c.results.length} controllers changed`); return; }
    render();
    toast(`${still} still didn't change`, true);
  }

  // A Big show just started (r = what api/show/start returned): the controllers that didn't join it.
  function showStarted(r, okText) {
    show({
      key: 'show', title: "Big show: some controllers didn't join", results: r?.results, okText,
      retry: async ids => {
        const res = await fetch('api/show/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'Could not retry');
        window.PanelLayout?.refreshShow?.().catch(() => {});
        return j.results;
      },
    });
  }

  // A scene was turned on (r = what api/scenes/<id>/activate returned).
  function sceneOn(s, r, okText) {
    show({
      key: 'scene', title: `${s.icon || '✨'} ${s.name}: not every controller changed`, results: r?.results, okText,
      retry: async ids => {
        const res = await fetch(`api/scenes/${encodeURIComponent(s.id)}/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ retry: ids }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'Could not retry');
        window.PanelApp.refreshStates?.();
        return j.results;
      },
    });
  }

  window.PanelResults = { show, showStarted, sceneOn, close, get current() { return card; } };
})();
