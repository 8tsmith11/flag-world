// A compact binary encoding for a generated World (or any value made of
// plain objects, arrays, Maps, Sets, typed arrays, strings, numbers,
// booleans, null and undefined), keeping shared references like structured
// clone does. The server encodes a freshly generated world once and clients
// download it instead of generating it again (see "World download" in
// PROTOCOL.md). Class instances come back as plain objects (World.fromData
// restores the World and Chunk prototypes).

const T = { UNDEF: 0, NULL: 1, TRUE: 2, FALSE: 3, INT: 4, FLOAT: 5, STR: 6, ARR: 7, OBJ: 8, MAP: 9, SET: 10, TYPED: 11, REF: 12 };
const TYPED = [Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray];
const MAGIC = 0x46574331; // "FWC1"

class Writer {
  constructor(size = 1 << 20) { this.buf = new Uint8Array(size); this.view = new DataView(this.buf.buffer); this.at = 0; }
  room(n) {
    if (this.at + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.at + n) size *= 2;
    const next = new Uint8Array(size); next.set(this.buf.subarray(0, this.at));
    this.buf = next; this.view = new DataView(next.buffer);
  }
  u8(v) { this.room(1); this.buf[this.at++] = v; }
  // Unsigned LEB128 (lengths, ids).
  uv(v) { this.room(5); while (v >= 0x80) { this.buf[this.at++] = (v & 0x7f) | 0x80; v >>>= 7; } this.buf[this.at++] = v; }
  i32(v) { this.room(4); this.view.setInt32(this.at, v, true); this.at += 4; }
  f64(v) { this.room(8); this.view.setFloat64(this.at, v, true); this.at += 8; }
  bytes(b) { this.room(b.length); this.buf.set(b, this.at); this.at += b.length; }
}

const textEncoder = new TextEncoder(), textDecoder = new TextDecoder();

export function encodeValue(root) {
  const w = new Writer(), refs = new Map(), strings = new Map();
  const str = (s) => {
    // Repeated strings (object keys above all) are sent once.
    const id = strings.get(s);
    if (id !== undefined) { w.uv(id * 2 + 1); return; }
    strings.set(s, strings.size);
    const b = textEncoder.encode(s);
    w.uv(b.length * 2); w.bytes(b);
  };
  const put = (v) => {
    switch (typeof v) {
      case 'undefined': w.u8(T.UNDEF); return;
      case 'boolean': w.u8(v ? T.TRUE : T.FALSE); return;
      case 'number':
        if ((v | 0) === v && !Object.is(v, -0)) { w.u8(T.INT); w.i32(v); } else { w.u8(T.FLOAT); w.f64(v); }
        return;
      case 'string': w.u8(T.STR); str(v); return;
      case 'object': break;
      default: w.u8(T.UNDEF); return; // functions, symbols: dropped like structured clone would refuse
    }
    if (v === null) { w.u8(T.NULL); return; }
    const ref = refs.get(v);
    if (ref !== undefined) { w.u8(T.REF); w.uv(ref); return; }
    refs.set(v, refs.size);
    if (ArrayBuffer.isView(v)) {
      const kind = TYPED.findIndex((C) => v instanceof C);
      if (kind < 0) throw new Error('worldCodec: unsupported view');
      w.u8(T.TYPED); w.u8(kind); w.uv(v.length);
      w.bytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    } else if (Array.isArray(v)) {
      w.u8(T.ARR); w.uv(v.length);
      for (let i = 0; i < v.length; i++) put(v[i]);
    } else if (v instanceof Map) {
      w.u8(T.MAP); w.uv(v.size);
      for (const [k, x] of v) { put(k); put(x); }
    } else if (v instanceof Set) {
      w.u8(T.SET); w.uv(v.size);
      for (const x of v) put(x);
    } else {
      const keys = Object.keys(v).filter((k) => typeof v[k] !== 'function');
      w.u8(T.OBJ); w.uv(keys.length);
      for (const k of keys) { str(k); put(v[k]); }
    }
  };
  w.u8(0); w.u8(0); w.u8(0); w.u8(0);
  w.view.setUint32(0, MAGIC, true);
  put(root);
  return w.buf.slice(0, w.at);
}

export function decodeValue(bytes) {
  // A plain Uint8Array (a Node Buffer's slice() doesn't copy).
  bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('Not an encoded world');
  let at = 4;
  const refs = [], strings = [];
  const uv = () => { let v = 0, shift = 0, b; do { b = bytes[at++]; v += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80); return v; };
  const str = () => {
    const n = uv();
    if (n & 1) return strings[(n - 1) / 2];
    const len = n / 2, s = textDecoder.decode(bytes.subarray(at, at + len));
    at += len; strings.push(s); return s;
  };
  const get = () => {
    const tag = bytes[at++];
    switch (tag) {
      case T.UNDEF: return undefined;
      case T.NULL: return null;
      case T.TRUE: return true;
      case T.FALSE: return false;
      case T.INT: { const v = view.getInt32(at, true); at += 4; return v; }
      case T.FLOAT: { const v = view.getFloat64(at, true); at += 8; return v; }
      case T.STR: return str();
      case T.REF: return refs[uv()];
      case T.TYPED: {
        const C = TYPED[bytes[at++]], length = uv(), size = length * C.BYTES_PER_ELEMENT;
        // A copy, so each array owns an aligned buffer it can be transferred with.
        const v = new C(bytes.slice(at, at + size).buffer);
        at += size; refs.push(v); return v;
      }
      case T.ARR: {
        const n = uv(), v = new Array(n); refs.push(v);
        for (let i = 0; i < n; i++) v[i] = get();
        return v;
      }
      case T.MAP: {
        const n = uv(), v = new Map(); refs.push(v);
        for (let i = 0; i < n; i++) { const k = get(); v.set(k, get()); }
        return v;
      }
      case T.SET: {
        const n = uv(), v = new Set(); refs.push(v);
        for (let i = 0; i < n; i++) v.add(get());
        return v;
      }
      case T.OBJ: {
        const n = uv(), v = {}; refs.push(v);
        for (let i = 0; i < n; i++) { const k = str(); v[k] = get(); }
        return v;
      }
      default: throw new Error(`worldCodec: bad tag ${tag}`);
    }
  };
  return get();
}
