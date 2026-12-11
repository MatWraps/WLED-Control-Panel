// A small MQTT 3.1.1 client, just what the Home Assistant bridge needs: connect (with login, TLS and a "last will"),
// publish (QoS 0, retained or not), subscribe with wildcards, keep-alive pings and automatic reconnects.
// No npm dependency, so the installers and the Home Assistant add-on stay as they are.
const net = require('net');
const tls = require('tls');
const { EventEmitter } = require('events');

// ---------- packet codec (shared with the test broker in sim/fake-mqtt.js) ----------
function encLen(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; out.push(b); } while (n > 0);
  return Buffer.from(out);
}
function str(s) { const b = Buffer.from(String(s), 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); }
function packet(type, flags, body) { return Buffer.concat([Buffer.from([(type << 4) | flags]), encLen(body.length), body]); }

/** Pull whole packets off the front of buf. Returns { packets: [{type, flags, body}], rest }. */
function decode(buf) {
  const packets = [];
  let i = 0;
  while (buf.length - i >= 2) {
    let mult = 1, len = 0, j = i + 1, b;
    do {
      if (j >= buf.length) return { packets, rest: buf.subarray(i) };
      b = buf[j++]; len += (b & 0x7f) * mult; mult *= 128;
      if (mult > 128 ** 4) throw new Error('bad MQTT length');
    } while (b & 0x80);
    if (buf.length < j + len) break;
    packets.push({ type: buf[i] >> 4, flags: buf[i] & 0x0f, body: buf.subarray(j, j + len) });
    i = j + len;
  }
  return { packets, rest: buf.subarray(i) };
}
function readStr(body, at) { const n = body.readUInt16BE(at); return [body.subarray(at + 2, at + 2 + n).toString('utf8'), at + 2 + n]; }
function parsePublish(p) {
  const qos = (p.flags >> 1) & 3;
  let [topic, at] = readStr(p.body, 0);
  let id = null;
  if (qos > 0) { id = p.body.readUInt16BE(at); at += 2; }
  return { topic, payload: p.body.subarray(at), qos, retain: !!(p.flags & 1), id };
}
function publishPacket(topic, payload, { retain = false } = {}) {
  return packet(3, retain ? 1 : 0, Buffer.concat([str(topic), Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8')]));
}
/** MQTT topic filter match with + and # wildcards. */
function matches(filter, topic) {
  const f = filter.split('/'), t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

const CONNACK_ERRORS = { 1: 'the broker does not speak MQTT 3.1.1', 2: 'client id refused', 3: 'broker unavailable', 4: 'wrong MQTT user name or password', 5: 'not allowed to connect (check the MQTT user)' };

class MqttClient extends EventEmitter {
  /** opts: { host, port, tls, username, password, clientId, keepalive (s), will: { topic, payload, retain } } */
  constructor(opts) {
    super();
    this.opts = { port: opts.tls ? 8883 : 1883, keepalive: 30, ...opts };
    this.subs = new Set();
    this.connected = false;
    this.closed = false;
    this.lastError = null;
    this.retryMs = 2000;
    this.nextId = 1;
    this._open();
  }

  _open() {
    if (this.closed) return;
    const o = this.opts;
    const sock = o.tls ? tls.connect({ host: o.host, port: o.port, servername: o.host, rejectUnauthorized: o.rejectUnauthorized !== false }) : net.connect({ host: o.host, port: o.port });
    this.sock = sock;
    let buf = Buffer.alloc(0);
    sock.setNoDelay?.(true);
    sock.on(o.tls ? 'secureConnect' : 'connect', () => sock.write(this._connectPacket()));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      let out;
      try { out = decode(buf); } catch (e) { this.lastError = e.message; sock.destroy(); return; }
      buf = Buffer.from(out.rest);
      for (const p of out.packets) this._onPacket(p);
    });
    sock.on('error', e => { this.lastError = e.code === 'ECONNREFUSED' ? `nothing answered at ${o.host}:${o.port}` : e.code === 'ENOTFOUND' ? `can't find ${o.host}` : e.message; });
    sock.on('close', () => {
      clearInterval(this.pinger); clearTimeout(this.pongWait);
      const was = this.connected;
      this.connected = false;
      if (was) this.emit('close');
      if (this.closed) return;
      this.reconnect = setTimeout(() => this._open(), this.retryMs);
      this.retryMs = Math.min(60000, this.retryMs * 2);
    });
  }

  _connectPacket() {
    const o = this.opts;
    let flags = 0x02; // clean session
    const payload = [str(o.clientId || 'wled-panel-' + process.pid)];
    if (o.will) { flags |= 0x04 | (o.will.retain ? 0x20 : 0); payload.push(str(o.will.topic), str(o.will.payload)); }
    if (o.username) { flags |= 0x80; payload.push(str(o.username)); if (o.password != null && o.password !== '') { flags |= 0x40; payload.push(str(o.password)); } }
    const ka = Buffer.alloc(2); ka.writeUInt16BE(o.keepalive);
    return packet(1, 0, Buffer.concat([str('MQTT'), Buffer.from([4, flags]), ka, ...payload]));
  }

  _onPacket(p) {
    if (p.type === 2) { // CONNACK
      const rc = p.body[1];
      if (rc !== 0) { this.lastError = CONNACK_ERRORS[rc] || 'broker refused the connection (' + rc + ')'; this.sock.destroy(); return; }
      this.connected = true; this.lastError = null; this.retryMs = 2000;
      clearInterval(this.pinger);
      this.pinger = setInterval(() => {
        this._write(packet(12, 0, Buffer.alloc(0)));
        clearTimeout(this.pongWait);
        this.pongWait = setTimeout(() => { this.lastError = 'broker stopped answering'; this.sock.destroy(); }, Math.max(5000, this.opts.keepalive * 500));
      }, this.opts.keepalive * 1000 * 0.75);
      if (this.subs.size) this._subscribe([...this.subs]);
      this.emit('connect');
    } else if (p.type === 3) { // PUBLISH
      const m = parsePublish(p);
      if (m.qos === 1) { const b = Buffer.alloc(2); b.writeUInt16BE(m.id); this._write(packet(4, 0, b)); }
      this.emit('message', m.topic, m.payload, m);
    } else if (p.type === 13) { // PINGRESP
      clearTimeout(this.pongWait);
    }
  }

  _write(b) { if (this.sock && !this.sock.destroyed) this.sock.write(b); }
  _subscribe(filters) {
    const id = Buffer.alloc(2); id.writeUInt16BE(this.nextId++ & 0xffff || 1);
    this._write(packet(8, 2, Buffer.concat([id, ...filters.map(f => Buffer.concat([str(f), Buffer.from([0])]))])));
  }

  subscribe(filter) { if (this.subs.has(filter)) return; this.subs.add(filter); if (this.connected) this._subscribe([filter]); }
  publish(topic, payload, opts) { if (!this.connected) return false; this._write(publishPacket(topic, payload, opts)); return true; }

  /** Close for good. Sends the "offline" message first when given (a clean DISCONNECT skips the broker's last will). */
  end(goodbye) {
    this.closed = true;
    clearTimeout(this.reconnect); clearInterval(this.pinger); clearTimeout(this.pongWait);
    if (this.connected) {
      if (goodbye) this._write(publishPacket(goodbye.topic, goodbye.payload, { retain: goodbye.retain }));
      this._write(packet(14, 0, Buffer.alloc(0)));
    }
    this.connected = false;
    if (this.sock) this.sock.end();
  }
}

/** "mqtt://user:pass@host:1883" or "mqtts://host" -> { host, port, tls, username, password } */
function parseUrl(u) {
  const url = new URL(u);
  if (!/^mqtts?:$/.test(url.protocol)) throw new Error('MQTT address must start with mqtt:// or mqtts://');
  const isTls = url.protocol === 'mqtts:';
  return { host: url.hostname, port: Number(url.port) || (isTls ? 8883 : 1883), tls: isTls, username: decodeURIComponent(url.username || ''), password: decodeURIComponent(url.password || '') };
}

module.exports = { MqttClient, parseUrl, matches, decode, packet, str, readStr, parsePublish, publishPacket, encLen };
