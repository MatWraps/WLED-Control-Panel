// Tiny MQTT 3.1.1 broker for tests: retained messages, + and # wildcards, last will, optional login. QoS 0 only.
// Run alone with: node sim/fake-mqtt.js [port]   (prints every message, handy to watch what the panel sends)
const net = require('net');
const { decode, packet, readStr, parsePublish, publishPacket, matches } = require('../lib/mqtt');

function start(port = 18830, { username, password, log = false } = {}) {
  const retained = new Map();
  const clients = new Set();
  const seen = []; // every PUBLISH received: { topic, payload, retain }
  const deliver = (topic, payload, retain) => {
    for (const c of clients) if ([...c.subs].some(f => matches(f, topic))) c.sock.write(publishPacket(topic, payload, { retain }));
  };
  const server = net.createServer(sock => {
    const c = { sock, subs: new Set(), will: null, ok: false };
    clients.add(c);
    let buf = Buffer.alloc(0);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      const out = decode(buf); buf = Buffer.from(out.rest);
      for (const p of out.packets) {
        if (p.type === 1) { // CONNECT
          let [, at] = readStr(p.body, 0); const flags = p.body[at + 1]; at += 4;
          let cid; [cid, at] = readStr(p.body, at);
          if (flags & 0x04) { let wt, wp; [wt, at] = readStr(p.body, at); [wp, at] = readStr(p.body, at); c.will = { topic: wt, payload: wp, retain: !!(flags & 0x20) }; }
          let u = '', pw = '';
          if (flags & 0x80) [u, at] = readStr(p.body, at);
          if (flags & 0x40) [pw, at] = readStr(p.body, at);
          const bad = username != null && (u !== username || pw !== password);
          sock.write(packet(2, 0, Buffer.from([0, bad ? 4 : 0])));
          if (bad) { sock.end(); continue; }
          c.ok = true; c.id = cid;
        } else if (p.type === 3) { // PUBLISH
          const m = parsePublish(p);
          seen.push({ topic: m.topic, payload: m.payload.toString(), retain: m.retain });
          if (log) console.log(m.retain ? 'R' : ' ', m.topic, m.payload.toString().slice(0, 200));
          if (m.retain) { if (m.payload.length) retained.set(m.topic, m.payload); else retained.delete(m.topic); }
          deliver(m.topic, m.payload, false);
        } else if (p.type === 8) { // SUBSCRIBE
          const id = p.body.subarray(0, 2); let at = 2; const granted = [];
          while (at < p.body.length) { let f; [f, at] = readStr(p.body, at); at++; c.subs.add(f); granted.push(0);
            for (const [t, v] of retained) if (matches(f, t)) sock.write(publishPacket(t, v, { retain: true })); }
          sock.write(packet(9, 0, Buffer.concat([id, Buffer.from(granted)])));
        } else if (p.type === 12) sock.write(packet(13, 0, Buffer.alloc(0)));
        else if (p.type === 14) { c.will = null; sock.end(); }
      }
    });
    const gone = () => {
      if (!clients.delete(c)) return;
      if (c.will) { if (c.will.retain) retained.set(c.will.topic, Buffer.from(c.will.payload)); deliver(c.will.topic, Buffer.from(c.will.payload), false); }
    };
    sock.on('close', gone); sock.on('error', gone);
  });
  server.listen(port);
  /** Publish from "Home Assistant" (a test). */
  const publish = (topic, payload, retain = false) => {
    const b = Buffer.from(payload);
    if (retain) { if (b.length) retained.set(topic, b); else retained.delete(topic); }
    deliver(topic, b, false);
  };
  return { server, retained, clients, seen, publish, close: () => { for (const c of clients) c.sock.destroy(); server.close(); } };
}

if (require.main === module) { const port = Number(process.argv[2]) || 1883; start(port, { log: true }); console.log('fake MQTT broker on ' + port); }
module.exports = { start };
