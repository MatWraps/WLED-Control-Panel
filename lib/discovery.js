// Finds WLED controllers on the LAN: mDNS (_wled._tcp) first, then a /24 subnet sweep as fallback.
const os = require('os');
const { probe, describe } = require('./wled');

function localSubnets() {
  const nets = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      // Skip link-local and common container bridges.
      if (a.address.startsWith('169.254.') || a.address.startsWith('172.17.')) continue;
      const prefix = a.address.split('.').slice(0, 3).join('.');
      if (!nets.includes(prefix)) nets.push(prefix);
    }
  }
  return nets;
}

function mdnsScan(durationMs = 3000) {
  return new Promise(resolve => {
    let Bonjour;
    try { ({ Bonjour } = require('bonjour-service')); } catch { return resolve(new Map()); }
    const found = new Map();
    let bonjour;
    try { bonjour = new Bonjour(); } catch { return resolve(new Map()); }
    const onUp = svc => {
      const ip = (svc.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || svc.referer?.address;
      if (ip) found.set(ip, svc.name);
    };
    const browser = bonjour.find({ type: 'wled' }, onUp);
    setTimeout(() => {
      try { browser.stop(); bonjour.destroy(); } catch { /* ignore */ }
      resolve(found); // Map ip -> mDNS instance name
    }, durationMs);
  });
}

async function sweep(prefixes, { concurrency = 64, timeout = 900, onProgress } = {}) {
  const ips = [];
  for (const p of prefixes) for (let i = 1; i < 255; i++) ips.push(`${p}.${i}`);
  const hits = [];
  let next = 0, done = 0;
  async function worker() {
    while (next < ips.length) {
      const ip = ips[next++];
      const info = await probe(ip, timeout);
      if (info) hits.push({ ip, info });
      done++;
      if (onProgress && done % 32 === 0) onProgress(done, ips.length);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return hits;
}

/**
 * Full discovery. Returns device records (not yet saved).
 * opts.subnets: override list like ["192.168.1"]; opts.skipSweep to only use mDNS.
 */
async function discover(opts = {}) {
  const results = new Map();
  const mdns = await mdnsScan(opts.mdnsMs ?? 3000);
  await Promise.all([...mdns].map(async ([ip, svcName]) => {
    const info = await probe(ip, 2000);
    if (info) results.set(ip, await describe(ip, info, 'mdns', svcName));
  }));
  if (!opts.skipSweep) {
    const subnets = opts.subnets?.length ? opts.subnets : localSubnets();
    const hits = await sweep(subnets, opts);
    await Promise.all(hits.filter(h => !results.has(h.ip)).map(async ({ ip, info }) => {
      results.set(ip, await describe(ip, info, 'scan', mdns.get(ip)));
    }));
  }
  return [...results.values()];
}

module.exports = { discover, localSubnets, mdnsScan, sweep };
