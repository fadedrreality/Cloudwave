// Minimal Discord RPC client over Discord's local IPC socket — no dependencies.
// Protocol: frames of [int32 opcode][int32 length][JSON], little-endian.
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

function socketPath(i) {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
  const dir = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  return path.join(dir, `discord-ipc-${i}`);
}

function openSocket(p) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(p, () => {
      s.off('error', reject);
      resolve(s);
    });
    s.once('error', reject);
  });
}

class DiscordIPC extends EventEmitter {
  constructor(clientId) {
    super();
    this.clientId = clientId;
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.pending = new Map();
    this.ready = null;
  }

  async connect() {
    // Discord listens on discord-ipc-0..9 (several clients, e.g. stable + canary, can run at once).
    for (let i = 0; i < 10 && !this.sock; i++) {
      try {
        this.sock = await openSocket(socketPath(i));
      } catch {}
    }
    if (!this.sock) throw new Error('Discord is not running');

    this.sock.on('data', (d) => this._onData(d));
    this.sock.on('error', () => {});
    this.sock.on('close', () => {
      this.sock = null;
      for (const p of this.pending.values()) p.reject(new Error('disconnected'));
      this.pending.clear();
      this.emit('close');
    });

    const handshake = new Promise((resolve, reject) => {
      this.ready = { resolve, reject };
      setTimeout(() => reject(new Error('handshake timed out')), 10000);
    });
    this._send(OP.HANDSHAKE, { v: 1, client_id: this.clientId });
    return handshake;
  }

  _send(op, payload) {
    if (!this.sock) return;
    const json = Buffer.from(JSON.stringify(payload));
    const header = Buffer.alloc(8);
    header.writeInt32LE(op, 0);
    header.writeInt32LE(json.length, 4);
    this.sock.write(Buffer.concat([header, json]));
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (this.buf.length < 8 + len) break;
      const body = this.buf.subarray(8, 8 + len).toString();
      this.buf = this.buf.subarray(8 + len);
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }
      this._handle(op, msg);
    }
  }

  _handle(op, msg) {
    if (op === OP.PING) return this._send(OP.PONG, msg);
    if (op === OP.CLOSE) {
      // e.g. invalid client id
      this.ready?.reject(new Error(msg.message || 'Discord closed the connection'));
      this.ready = null;
      return this.close();
    }
    if (op !== OP.FRAME) return;
    if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
      this.ready?.resolve(msg.data);
      this.ready = null;
      return;
    }
    const p = this.pending.get(msg.nonce);
    if (!p) return;
    this.pending.delete(msg.nonce);
    if (msg.evt === 'ERROR') p.reject(new Error(msg.data?.message || 'RPC error'));
    else p.resolve(msg.data);
  }

  request(cmd, args) {
    return new Promise((resolve, reject) => {
      if (!this.sock) return reject(new Error('not connected'));
      const nonce = crypto.randomUUID();
      this.pending.set(nonce, { resolve, reject });
      this._send(OP.FRAME, { cmd, args, nonce });
      setTimeout(() => this.pending.delete(nonce) && reject(new Error('request timed out')), 10000);
    });
  }

  setActivity(activity) {
    return this.request('SET_ACTIVITY', { pid: process.pid, activity });
  }

  clearActivity() {
    return this.request('SET_ACTIVITY', { pid: process.pid });
  }

  close() {
    const s = this.sock;
    this.sock = null;
    if (s) s.destroy();
  }
}

module.exports = { DiscordIPC };
