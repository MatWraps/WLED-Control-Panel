// A tiny stand-in for Music Assistant's Sendspin server, for testing the panel's Music Assistant source without
// Home Assistant. Accepts the legacy (unencrypted) client/hello, answers clock sync, and streams a 2-beats-per-second
// bass thump with a treble tone as PCM, timestamped 300 ms ahead like a real server.
// Usage: node sim/fake-sendspin.js [port]   (then set the panel's Music Assistant address to 127.0.0.1:<port>)
const http = require('http');
const crypto = require('crypto');

const nowUs = () => Number(process.hrtime.bigint() / 1000n);

function frame(data, opcode) {
  const len = data.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]) : null;
  if (!head) { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); return Buffer.concat([h, data]); }
  return Buffer.concat([head, data]);
}

function createServer({ port = 8927, log = () => {} } = {}) {
  const clients = new Set();
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  server.on('upgrade', (req, sock) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const c = { sock, hello: null, state: null, streamTimer: null };
    clients.add(c);
    const sendJson = (type, payload) => sock.write(frame(Buffer.from(JSON.stringify({ type, payload })), 1));
    c.sendJson = sendJson;
    c.sendBin = b => sock.write(frame(b, 2));
    let buf = Buffer.alloc(0);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const masked = buf[1] & 128; const mask = masked ? buf.subarray(off, off + 4) : null; if (masked) off += 4;
        if (buf.length < off + len) return;
        const payload = Buffer.from(buf.subarray(off, off + len)); buf = buf.subarray(off + len);
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        if (op === 8) { sock.end(); return; }
        if (op === 9) { sock.write(frame(payload, 10)); continue; }
        if (op !== 1) continue;
        const m = JSON.parse(payload.toString());
        const rx = nowUs();
        log(m.type);
        if (m.type === 'client/hello') { c.hello = m.payload; sendJson('server/hello', { server_id: 'fake', name: 'Fake Music Assistant', version: 1, active_roles: ['player@v1'], connection_reason: 'discovery' }); }
        else if (m.type === 'client/time') sendJson('server/time', { client_transmitted: m.payload.client_transmitted, server_received: rx, server_transmitted: nowUs() });
        else if (m.type === 'client/state') c.state = m.payload;
      }
    });
    sock.on('close', () => { clearInterval(c.streamTimer); clients.delete(c); });
    sock.on('error', () => {});
  });

  // Stream ~20 ms PCM chunks (48 kHz stereo 16-bit) until stopped.
  function play(c, { bpm = 120 } = {}) {
    const rate = 48000, n = 960;
    c.sendJson('stream/start', { player: { codec: 'pcm', sample_rate: rate, channels: 2, bit_depth: 16 } });
    let t0 = nowUs() + 300_000, sample = 0;
    const beatEvery = Math.round((rate * 60) / bpm);
    const push = () => {
      while (t0 < nowUs() + 400_000) {
        const b = Buffer.alloc(9 + n * 4);
        b[0] = 4; b.writeBigInt64BE(BigInt(Math.round(t0)), 1);
        for (let i = 0; i < n; i++, sample++) {
          const inBeat = sample % beatEvery, env = Math.exp(-inBeat / (rate * 0.06));
          const v = 0.8 * env * Math.sin((2 * Math.PI * 60 * sample) / rate) + 0.05 * Math.sin((2 * Math.PI * 5000 * sample) / rate);
          const s = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
          b.writeInt16LE(s, 9 + i * 4); b.writeInt16LE(s, 9 + i * 4 + 2);
        }
        c.sendBin(b);
        t0 += (n / rate) * 1e6;
      }
    };
    push();
    c.streamTimer = setInterval(push, 20);
  }
  function stop(c) { clearInterval(c.streamTimer); c.sendJson('stream/end', {}); }

  return new Promise(r => server.listen(port, '127.0.0.1', () => r({ server, clients, play, stop, port: server.address().port, close: () => { for (const c of clients) c.sock.destroy(); server.close(); } })));
}

if (require.main === module) {
  createServer({ port: Number(process.argv[2]) || 8927, log: t => console.log('<-', t) }).then(s => {
    console.log(`Fake Sendspin server on ws://127.0.0.1:${s.port}/sendspin. Playing to every client that says hello.`);
    setInterval(() => { for (const c of s.clients) if (c.hello && !c.streamTimer) play(c); }, 1000);
    function play(c) { s.play(c); }
  });
}

module.exports = { createServer };
