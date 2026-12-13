// Safe downloads from links people paste (pictures, picture catalogs).
// The panel usually runs inside a home network, so a link must never be able to make it talk to the router, a NAS,
// a WLED controller or anything else that isn't on the public internet. Every hop (the first address and each redirect)
// is checked, the address is checked at connect time (so a name can't resolve to a public address for the check and a
// private one for the request), redirects are capped, and the size limit is enforced while the bytes arrive.
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');

const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) blocked.addSubnet(a, p, 'ipv6');

/** Expand an IPv6 address to 8 numbers (null if it isn't one). */
function v6words(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (net.isIPv4(dotted[2]) === false) return null;
    const b = dotted[2].split('.').map(Number);
    s = dotted[1] + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const words = [...head, ...Array(fill).fill('0'), ...tail].map(w => parseInt(w, 16));
  return words.length === 8 && words.every(w => w >= 0 && w <= 0xffff) ? words : null;
}

/** True only for an address on the public internet. */
function isPublicAddress(ip) {
  ip = String(ip || '').replace(/^\[|\]$/g, '');
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  if (!net.isIPv6(ip)) return false;
  const w = v6words(ip);
  if (!w) return false;
  // IPv4 written as IPv6 (::ffff:a.b.c.d and the old ::a.b.c.d): judge the IPv4 address inside
  if (w.slice(0, 5).every(x => x === 0) && (w[5] === 0xffff || w[5] === 0)) {
    if (w[5] === 0 && w[6] === 0) return false; // ::, ::1 and friends
    return isPublicAddress([w[6] >> 8, w[6] & 255, w[7] >> 8, w[7] & 255].join('.'));
  }
  if ((w[0] & 0xe000) !== 0x2000) return false; // only 2000::/3 is public unicast (no fc00::/7, fe80::/10, ff00::/8...)
  return !blocked.check(ip, 'ipv6');
}

class LinkError extends Error {}

/** A dns.lookup that refuses names pointing at private addresses. Used by the socket itself, so it can't be fooled. */
function guardedLookup(allow) {
  return (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err);
      const bad = addrs.find(a => !allow(a.address));
      if (!addrs.length || bad) return cb(new LinkError('That link points to a device on your own network, which the panel won\'t download from'));
      if (options.all) cb(null, addrs);
      else cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

/**
 * Download a link with the safety rules above. Resolves { status, type, bytes, url } (url = after redirects).
 * opts: maxBytes (default 25 MB), timeout ms (whole download, default 15 s), maxRedirects (default 5), headers.
 * opts.allow(ip) replaces the public-address rule (tests only).
 */
function safeFetch(link, opts = {}) {
  const { maxBytes = 25e6, timeout = 15000, maxRedirects = 5, headers = {}, allow = isPublicAddress } = opts;
  const tooBig = `That picture is over ${Math.round(maxBytes / 1e6)} MB`;
  const deadline = Date.now() + timeout;
  const hop = (url, left) => new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new LinkError('That is not a web address')); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new LinkError('Use an http or https link'));
    if (u.username || u.password) return reject(new LinkError('Links with a user name or password aren\'t supported'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !allow(host)) return reject(new LinkError('That link points to a device on your own network, which the panel won\'t download from'));
    const ms = deadline - Date.now();
    if (ms <= 0) return reject(new LinkError('The site took too long to answer'));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { headers: { 'User-Agent': 'WLED-Panel', ...headers }, lookup: guardedLookup(allow), agent: false }, res => {
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && loc) {
        res.resume();
        clearTimeout(timer);
        if (left <= 0) return reject(new LinkError('That link redirects too many times'));
        let next;
        try { next = new URL(loc, u).href; } catch { return reject(new LinkError('That link redirects to a bad address')); }
        return hop(next, left - 1).then(resolve, reject);
      }
      const len = Number(res.headers['content-length'] || 0);
      if (len > maxBytes) { req.destroy(); clearTimeout(timer); return reject(new LinkError(tooBig)); }
      const chunks = [];
      let got = 0;
      res.on('data', c => {
        got += c.length;
        if (got > maxBytes) { clearTimeout(timer); req.destroy(); return reject(new LinkError(tooBig)); }
        chunks.push(c);
      });
      res.on('end', () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode, type: String(res.headers['content-type'] || '').split(';')[0].trim(), bytes: Buffer.concat(chunks), url: u.href });
      });
      res.on('error', e => { clearTimeout(timer); reject(e); });
    });
    const timer = setTimeout(() => { req.destroy(); reject(new LinkError('The site took too long to answer')); }, ms);
    req.on('error', e => { clearTimeout(timer); reject(e instanceof LinkError ? e : e.cause instanceof LinkError ? e.cause : e); });
  });
  return hop(link, maxRedirects);
}

module.exports = { safeFetch, isPublicAddress, LinkError };
