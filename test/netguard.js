// Safety checks for downloads from pasted links (lib/netguard.js). Run: npm test
// Nothing here touches the internet: a local server plays the "site", and the test-only allow() rule lets the
// loopback address through only where a test needs a working download.
const assert = require('assert');
const http = require('http');
const os = require('os');
const path = require('path');
process.env.WLED_PANEL_DATA = require('fs').mkdtempSync(path.join(os.tmpdir(), 'wledpanel-net-'));
const { safeFetch, isPublicAddress } = require('../lib/netguard');
const media = require('../lib/media');

const PRIVATE = [
  '127.0.0.1', '127.8.9.10', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.50', '169.254.169.254', '100.64.0.1',
  '0.0.0.0', '224.0.0.251', '239.255.255.250', '255.255.255.255', '198.18.0.1', '192.0.2.1',
  '::', '::1', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12:3456::1', 'ff02::1', 'fec0::1', '2001:db8::1', '64:ff9b::7f00:1',
  '2002:7f00:1::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:192.168.0.1', '::ffff:c0a8:1', '::127.0.0.1', '[::1]',
  '', 'localhost', 'not an ip',
];
const PUBLIC = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001::1', '::ffff:8.8.8.8'];

(async () => {
  for (const ip of PRIVATE) assert.strictEqual(isPublicAddress(ip), false, `${ip} must count as private`);
  for (const ip of PUBLIC) assert.strictEqual(isPublicAddress(ip), true, `${ip} must count as public`);

  // A fake "site" with every trick in the book
  const gif = Buffer.from('GIF89a-pretend');
  const site = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/pic.gif') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(gif); }
    if (u.pathname === '/to-pic') { res.writeHead(302, { Location: '/pic.gif' }); return res.end(); }
    if (u.pathname === '/to-router') { res.writeHead(302, { Location: 'http://192.168.1.1/admin.png' }); return res.end(); }
    if (u.pathname === '/to-metadata') { res.writeHead(307, { Location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
    if (u.pathname === '/to-v6') { res.writeHead(301, { Location: 'http://[::1]:1/x.gif' }); return res.end(); }
    if (u.pathname === '/to-file') { res.writeHead(302, { Location: 'file:///etc/passwd' }); return res.end(); }
    if (u.pathname === '/loop') { res.writeHead(302, { Location: `/loop?n=${Number(u.searchParams.get('n') || 0) + 1}` }); return res.end(); }
    if (u.pathname === '/big-declared') { res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': 5000 }); return res.end(Buffer.alloc(5000)); }
    if (u.pathname === '/big-streamed') { // no Content-Length, keeps sending
      res.writeHead(200, { 'Content-Type': 'image/gif' });
      let sent = 0;
      const t = setInterval(() => { if (sent > 1e6 || res.destroyed) { clearInterval(t); return res.end(); } res.write(Buffer.alloc(1000)); sent += 1000; }, 1);
      res.on('close', () => clearInterval(t));
      return;
    }
    if (u.pathname === '/slow') return setTimeout(() => res.end('late'), 3000);
    res.writeHead(404); res.end();
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${site.address().port}`;
  const loopbackOnly = ip => ip === '127.0.0.1';
  const rejects = async (p, re, why) => {
    try { await p; } catch (e) { assert.match(e.message, re, `${why}: ${e.message}`); return; }
    assert.fail(`${why}: should have been refused`);
  };

  // Default rules: no local or private addresses, by number or by name
  await rejects(safeFetch(`${base}/pic.gif`), /own network/, 'loopback by number');
  await rejects(safeFetch(`http://localhost:${site.address().port}/pic.gif`), /own network/, 'loopback by name');
  await rejects(safeFetch('http://192.168.1.1/x.png'), /own network/, 'router');
  await rejects(safeFetch('http://[::1]/x.png'), /own network/, 'IPv6 loopback');
  await rejects(safeFetch('http://[::ffff:127.0.0.1]/x.png'), /own network/, 'IPv4-mapped IPv6');
  await rejects(safeFetch('http://2130706433/x.png'), /own network/, 'loopback written as one number');
  await rejects(safeFetch('http://0x7f.1/x.png'), /own network/, 'loopback written in hex');
  await rejects(safeFetch('file:///etc/passwd'), /http or https/, 'file link');
  await rejects(safeFetch('ftp://example.com/x.gif'), /http or https/, 'ftp link');
  await rejects(safeFetch('nonsense'), /not a web address/, 'garbage');
  await rejects(safeFetch('http://user:pw@example.com/x.gif'), /user name/, 'credentials in link');

  // With the loopback "site" allowed, downloads work and every redirect hop is checked again
  let r = await safeFetch(`${base}/pic.gif`, { allow: loopbackOnly });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.type, 'image/gif');
  assert.ok(r.bytes.equals(gif));
  r = await safeFetch(`${base}/to-pic`, { allow: loopbackOnly });
  assert.ok(r.bytes.equals(gif), 'a redirect to an allowed address is followed');
  assert.match(r.url, /\/pic\.gif$/);
  await rejects(safeFetch(`${base}/to-router`, { allow: loopbackOnly }), /own network/, 'redirect to the router');
  await rejects(safeFetch(`${base}/to-metadata`, { allow: loopbackOnly }), /own network/, 'redirect to link-local');
  await rejects(safeFetch(`${base}/to-v6`, { allow: loopbackOnly }), /own network/, 'redirect to IPv6 loopback');
  await rejects(safeFetch(`${base}/to-file`, { allow: loopbackOnly }), /http or https/, 'redirect to a file link');
  await rejects(safeFetch(`${base}/loop`, { allow: loopbackOnly }), /redirects too many/, 'redirect loop');
  r = await safeFetch(`${base}/to-pic`, { allow: loopbackOnly, maxRedirects: 1 });
  assert.strictEqual(r.status, 200, 'one redirect is fine with maxRedirects 1');
  await rejects(safeFetch(`${base}/to-pic`, { allow: loopbackOnly, maxRedirects: 0 }), /redirects too many/, 'maxRedirects 0');

  // Size limit: from Content-Length and while the bytes arrive
  await rejects(safeFetch(`${base}/big-declared`, { allow: loopbackOnly, maxBytes: 1000 }), /over/, 'declared too big');
  const t0 = Date.now();
  await rejects(safeFetch(`${base}/big-streamed`, { allow: loopbackOnly, maxBytes: 20000 }), /over/, 'streamed too big');
  assert.ok(Date.now() - t0 < 2000, 'stops as soon as the limit is passed');
  await rejects(safeFetch(`${base}/slow`, { allow: loopbackOnly, timeout: 300 }), /too long/, 'timeout');

  // The panel's own "add picture from a link" uses the rules (no allow() override possible from outside)
  await rejects(media.fetchLink(`${base}/pic.gif`), /own network/, 'fetchLink to loopback');
  await rejects(media.fetchLink('http://169.254.169.254/latest/meta-data/'), /own network/, 'fetchLink to link-local');
  await rejects(media.fetchLink('javascript:alert(1)'), /http or https/, 'fetchLink to a javascript link');

  site.close();
  console.log('netguard tests passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
