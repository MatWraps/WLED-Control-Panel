// Per-controller results for actions that touch several controllers at once (groups, quick actions, scenes,
// Big show, scans). Each result is { id, name, ok, error?, waiting? } so the screen can say which controllers
// changed, which didn't, and retry just the ones that failed.
const store = require('./store');

// Turn low-level network errors into something a person can act on.
function plainError(msg) {
  const m = String(msg || '');
  if (!m) return 'Did not answer.';
  if (/abort|timeout|timed out/i.test(m)) return 'Did not answer in time.';
  if (/ECONNREFUSED|fetch failed|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket hang up|other side closed/i.test(m)) return 'Could not be reached.';
  if (/HTTP 503/.test(m)) return 'Was busy and did not take the change.';
  if (/HTTP (\d+)/.test(m)) return `Answered with an error (HTTP ${m.match(/HTTP (\d+)/)[1]}).`;
  return m;
}

// Fill in names and plain errors. Results that are waiting for another app (xLights, FPP) count as fine.
function named(results) {
  return (results || []).map(r => {
    const dev = store.getDevice(r.id);
    const out = { ...r, name: r.name || dev?.name || r.id };
    if (!r.ok && r.error) { out.detail = r.error; out.error = plainError(r.error); }
    else if (!r.ok) out.error = 'Did not answer.';
    return out;
  });
}

// One entry per controller: if the same controller appears twice (e.g. "turn on" then "start the show"), a failure wins.
function merge(...lists) {
  const by = new Map();
  for (const r of lists.flat()) {
    if (!r || !r.id) continue;
    const prev = by.get(r.id);
    if (!prev || (prev.ok && !r.ok) || (prev.waiting && !r.waiting && r.ok)) by.set(r.id, r);
  }
  return [...by.values()];
}

const failedIds = results => (results || []).filter(r => !r.ok).map(r => r.id);

module.exports = { plainError, named, merge, failedIds };
