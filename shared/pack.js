// Compact binary encoding for plain data: numbers, strings, booleans, null,
// undefined, arrays, plain objects, Maps, Sets and typed arrays (copied as
// raw bytes). The server uses it to send world metadata to clients
// (shared/worldStream.js); functions and class instances are not supported.
const T = { NULL: 0, UNDEF: 1, FALSE: 2, TRUE: 3, NUM: 4, INT: 5, STR: 6, ARR: 7, OBJ: 8, MAP: 9, SET: 10, TYPED: 11 };
const TYPED = [Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, Uint8ClampedArray];
const encoder = new TextEncoder(), decoder = new TextDecoder();

class Writer {
  constructor() { this.buf = new Uint8Array(1 << 16); this.view = new DataView(this.buf.buffer); this.n = 0; }
  room(k) {
    if (this.n + k <= this.buf.length) return;
    let size = this.buf.length * 2; while (size < this.n + k) size *= 2;
    const next = new Uint8Array(size); next.set(this.buf.subarray(0, this.n));
    this.buf = next; this.view = new DataView(next.buffer);
  }
  u8(v) { this.room(1); this.buf[this.n++] = v; }
  u32(v) { this.room(4); this.view.setUint32(this.n, v, true); this.n += 4; }
  i32(v) { this.room(4); this.view.setInt32(this.n, v, true); this.n += 4; }
  f64(v) { this.room(8); this.view.setFloat64(this.n, v, true); this.n += 8; }
  bytes(b) { this.room(b.length); this.buf.set(b, this.n); this.n += b.length; }
  str(s) { const b = encoder.encode(s); this.u32(b.length); this.bytes(b); }
}

function write(w, v) {
  if (v === null) return w.u8(T.NULL);
  switch (typeof v) {
    case 'undefined': case 'function': return w.u8(T.UNDEF);
    case 'boolean': return w.u8(v ? T.TRUE : T.FALSE);
    case 'number':
      if (Number.isInteger(v) && v >= -0x80000000 && v <= 0x7fffffff && !Object.is(v, -0)) { w.u8(T.INT); return w.i32(v); }
      w.u8(T.NUM); return w.f64(v);
    case 'string': w.u8(T.STR); return w.str(v);
  }
  if (ArrayBuffer.isView(v)) {
    const type = TYPED.findIndex(C => v instanceof C);
    if (type < 0) throw new Error('pack: unsupported view');
    w.u8(T.TYPED); w.u8(type); w.u32(v.length);
    return w.bytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  }
  if (Array.isArray(v)) { w.u8(T.ARR); w.u32(v.length); for (const x of v) write(w, x); return; }
  if (v instanceof Map) { w.u8(T.MAP); w.u32(v.size); for (const [k, x] of v) { write(w, k); write(w, x); } return; }
  if (v instanceof Set) { w.u8(T.SET); w.u32(v.size); for (const x of v) write(w, x); return; }
  const keys = Object.keys(v).filter(k => typeof v[k] !== 'function');
  w.u8(T.OBJ); w.u32(keys.length);
  for (const k of keys) { w.str(k); write(w, v[k]); }
}

export function pack(value) {
  const w = new Writer(); write(w, value);
  return w.buf.subarray(0, w.n);
}

export function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let n = 0;
  const u32 = () => { const v = view.getUint32(n, true); n += 4; return v; };
  const str = () => { const len = u32(); const s = decoder.decode(bytes.subarray(n, n + len)); n += len; return s; };
  const read = () => {
    const tag = bytes[n++];
    switch (tag) {
      case T.NULL: return null;
      case T.UNDEF: return undefined;
      case T.FALSE: return false;
      case T.TRUE: return true;
      case T.INT: { const v = view.getInt32(n, true); n += 4; return v; }
      case T.NUM: { const v = view.getFloat64(n, true); n += 8; return v; }
      case T.STR: return str();
      case T.ARR: { const len = u32(), out = new Array(len); for (let i = 0; i < len; i++) out[i] = read(); return out; }
      case T.MAP: { const len = u32(), out = new Map(); for (let i = 0; i < len; i++) { const k = read(); out.set(k, read()); } return out; }
      case T.SET: { const len = u32(), out = new Set(); for (let i = 0; i < len; i++) out.add(read()); return out; }
      case T.OBJ: { const len = u32(), out = {}; for (let i = 0; i < len; i++) { const k = str(); out[k] = read(); } return out; }
      case T.TYPED: {
        const C = TYPED[bytes[n++]], len = u32();
        const byteLength = len * C.BYTES_PER_ELEMENT;
        // Copy into a fresh buffer (the source may be unaligned or shared).
        const out = new C(len);
        new Uint8Array(out.buffer).set(bytes.subarray(n, n + byteLength));
        n += byteLength; return out;
      }
      default: throw new Error(`unpack: bad tag ${tag} at ${n - 1}`);
    }
  };
  return read();
}
