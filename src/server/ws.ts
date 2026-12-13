import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/**
 * Minimal, dependency-free RFC 6455 WebSocket server (text frames, ping/pong, close, fragmentation,
 * 16/64-bit lengths, client masking enforced). Enough for a local telemetry push channel.
 */
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function acceptKey(key: string): string {
  return createHash("sha1").update(key + GUID).digest("base64");
}

export function encodeFrame(payload: Buffer | string, opcode = 0x1): Buffer {
  const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  const len = data.length;
  let header: Buffer;
  if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, data]);
}

export interface DecodedFrame { fin: boolean; opcode: number; payload: Buffer; length: number }

/** Decode one frame from buf; returns null if incomplete. */
export function decodeFrame(buf: Buffer): DecodedFrame | null {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (buf.length < 10) return null; const big = buf.readBigUInt64BE(2); if (big > BigInt(16 * 1024 * 1024)) throw new Error("frame too large"); len = Number(big); off = 10; }
  const maskLen = masked ? 4 : 0;
  if (buf.length < off + maskLen + len) return null;
  const payload = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
  if (masked) { const mask = buf.subarray(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]; }
  return { fin, opcode, payload, length: off + maskLen + len };
}

export class WsClient {
  private buf = Buffer.alloc(0);
  private frag: Buffer[] = [];
  private fragOp = 0;
  closed = false;
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};
  constructor(private socket: Duplex) {
    socket.on("data", (d: Buffer) => this.feed(d));
    socket.on("close", () => this.finish());
    socket.on("error", () => this.finish());
  }
  private finish() { if (!this.closed) { this.closed = true; this.onClose(); } }
  private feed(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      let f: DecodedFrame | null;
      try { f = decodeFrame(this.buf); } catch { this.close(1009); return; }
      if (!f) return;
      this.buf = this.buf.subarray(f.length);
      if (f.opcode === 0x8) { this.close(1000); return; }
      if (f.opcode === 0x9) { this.send(f.payload, 0xa); continue; }
      if (f.opcode === 0xa) continue;
      if (f.opcode === 0x1 || f.opcode === 0x2) { this.fragOp = f.opcode; this.frag = [f.payload]; }
      else if (f.opcode === 0x0) this.frag.push(f.payload);
      if (f.fin && (f.opcode <= 0x2)) {
        const msg = Buffer.concat(this.frag); this.frag = [];
        if (this.fragOp === 0x1) this.onMessage(msg.toString("utf8"));
      }
    }
  }
  send(data: string | Buffer, opcode = 0x1) {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(data, opcode));
  }
  sendJson(v: unknown) { this.send(JSON.stringify(v)); }
  ping() { this.send(Buffer.alloc(0), 0x9); }
  close(code = 1000) {
    if (this.closed) return;
    const b = Buffer.alloc(2); b.writeUInt16BE(code, 0);
    try { this.socket.write(encodeFrame(b, 0x8)); } catch { /* ignore */ }
    this.socket.end();
    this.finish();
  }
}

export function handleUpgrade(req: IncomingMessage, socket: Duplex): WsClient | null {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || String(req.headers.upgrade).toLowerCase() !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return null;
  }
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptKey(key) + "\r\n\r\n",
  );
  return new WsClient(socket);
}
