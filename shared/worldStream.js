// The server streams the world to clients instead of each client generating
// it (PROTOCOL.md, "World streaming"). Binary WebSocket frames start with a
// kind byte (FRAME); the payload formats are built and read here so the
// server and client agree:
//   WORLD_INFO  deflated pack(): the generator's metadata (everything but
//               chunks), the chunk-column index and the world's sizes.
//   COLUMNS     chunk columns, every chunk of each, run-length encoded.
//   LOD         deflated far-terrain summaries of chunk columns (lodRuns).
//   RAYS        deflated first/last light-opaque cell of every horizontal
//               row, which sky/void lighting needs across the whole world.
// Compression is done by the caller (zlib on the server, DecompressionStream
// in the browser).
import { CHUNK_SIZE } from './config.js';
import { getBlockDef, isWater, isLava } from './blocks.js';
import { chunkKey } from './world.js';

export const FRAME = { WORLD_INFO: 1, COLUMNS: 2, LOD: 3, RAYS: 4 };
const CHUNK_VOLUME = CHUNK_SIZE ** 3;

// World metadata sent to clients: everything the generator produced but the
// voxels and the server-only goblin construction plan.
export function worldMeta(world) {
  const meta = {};
  for (const [key, value] of Object.entries(world)) {
    if (key === 'chunks' || key === 'goblinPlan' || typeof value === 'function' || key === 'onBlockChanged') continue;
    meta[key] = value;
  }
  return meta;
}

// Chunk columns present in the world, as [cx, cz, cx, cz, ...].
export function columnIndex(world) {
  const seen = new Set(), out = [];
  for (const chunk of world.chunks.values()) {
    const key = chunk.cx + ',' + chunk.cz;
    if (seen.has(key)) continue;
    seen.add(key); out.push(chunk.cx, chunk.cz);
  }
  return Int32Array.from(out);
}

export function columnChunks(world, cx, cz) {
  const out = [];
  for (let cy = Math.floor(world.minY / CHUNK_SIZE); cy <= Math.floor((world.sizeY - 1) / CHUNK_SIZE); cy++) {
    const chunk = world.chunks.get(chunkKey(cx, cy, cz));
    if (chunk) out.push(chunk);
  }
  return out;
}

class Bytes {
  constructor(size = 1 << 15) { this.buf = new Uint8Array(size); this.view = new DataView(this.buf.buffer); this.n = 0; }
  room(k) {
    if (this.n + k <= this.buf.length) return;
    let size = this.buf.length * 2; while (size < this.n + k) size *= 2;
    const next = new Uint8Array(size); next.set(this.buf.subarray(0, this.n));
    this.buf = next; this.view = new DataView(next.buffer);
  }
  u8(v) { this.room(1); this.buf[this.n++] = v; }
  u16(v) { this.room(2); this.view.setUint16(this.n, v, true); this.n += 2; }
  i16(v) { this.room(2); this.view.setInt16(this.n, v, true); this.n += 2; }
  i32(v) { this.room(4); this.view.setInt32(this.n, v, true); this.n += 4; }
  done() { return this.buf.subarray(0, this.n); }
}

// COLUMNS payload: u16 count, then per column i32 cx, i32 cz, u16 chunks,
// per chunk i16 cy, u16 runs, runs of (u8 id, u16 length).
export function encodeColumns(world, columns) {
  const out = new Bytes();
  out.u16(columns.length);
  for (const [cx, cz] of columns) {
    const chunks = columnChunks(world, cx, cz);
    out.i32(cx); out.i32(cz); out.u16(chunks.length);
    for (const chunk of chunks) {
      const b = chunk.blocks;
      out.i16(chunk.cy);
      const countAt = out.n; out.u16(0);
      let runs = 0;
      for (let i = 0; i < CHUNK_VOLUME;) {
        const id = b[i]; let j = i + 1;
        while (j < CHUNK_VOLUME && b[j] === id && j - i < 0xffff) j++;
        out.u8(id); out.u16(j - i); runs++; i = j;
      }
      out.view.setUint16(countAt, runs, true);
    }
  }
  return out.done();
}

// -> [{ cx, cz, chunks: [{ cy, blocks: Uint8Array }] }]
export function decodeColumns(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let n = 0;
  const count = view.getUint16(n, true); n += 2;
  const columns = [];
  for (let c = 0; c < count; c++) {
    const cx = view.getInt32(n, true), cz = view.getInt32(n + 4, true), chunkCount = view.getUint16(n + 8, true); n += 10;
    const chunks = [];
    for (let k = 0; k < chunkCount; k++) {
      const cy = view.getInt16(n, true), runs = view.getUint16(n + 2, true); n += 4;
      const blocks = new Uint8Array(CHUNK_VOLUME);
      let i = 0;
      for (let r = 0; r < runs; r++) {
        const id = bytes[n], length = view.getUint16(n + 1, true); n += 3;
        if (id) blocks.fill(id, i, i + length);
        i += length;
      }
      chunks.push({ cy, blocks });
    }
    columns.push({ cx, cz, chunks });
  }
  return columns;
}

// ---- Horizontal light rays ----
// rows.x: per (z, y) the first and last x of a light-opaque block (Int16
// pairs; NONE when the row has none). rows.z: the same per (x, y) along z.
export const RAY_NONE = [32767, -32768];
const OPAQUE = new Uint8Array(256);
for (let id = 1; id < 256; id++) OPAQUE[id] = getBlockDef(id)?.lightOpaque ? 1 : 0;

export function emptyRows(world) {
  const height = world.sizeY - world.minY;
  const make = (count) => { const a = new Int16Array(count * 2); for (let i = 0; i < count; i++) { a[2 * i] = RAY_NONE[0]; a[2 * i + 1] = RAY_NONE[1]; } return a; };
  return { x: make(world.sizeZ * height), z: make(world.sizeX * height) };
}
export const rowIndexX = (world, y, z) => z + world.sizeZ * (y - world.minY);
export const rowIndexZ = (world, x, y) => x + world.sizeX * (y - world.minY);

function extend(rows, i, v) {
  if (v < rows[2 * i]) rows[2 * i] = v;
  if (v > rows[2 * i + 1]) rows[2 * i + 1] = v;
}
// An opaque block at (x, y, z) extends its two rows.
export function addOpaque(world, rows, x, y, z) {
  // Like the lighting's rays, only cells inside the world's bounds count (the
  // duel arenas are built outside them).
  if (y < world.minY || y >= world.sizeY || x < 0 || z < 0 || x >= world.sizeX || z >= world.sizeZ) return;
  extend(rows.x, rowIndexX(world, y, z), x);
  extend(rows.z, rowIndexZ(world, x, y), z);
}
// Exact rows after a block stopped being opaque (the server has the whole world).
export function rescanRows(world, rows, x, y, z) {
  if (y < world.minY || y >= world.sizeY || x < 0 || z < 0 || x >= world.sizeX || z >= world.sizeZ) return;
  const ix = rowIndexX(world, y, z), iz = rowIndexZ(world, x, y);
  if (rows.x[2 * ix] === x || rows.x[2 * ix + 1] === x) {
    rows.x[2 * ix] = RAY_NONE[0]; rows.x[2 * ix + 1] = RAY_NONE[1];
    for (let v = 0; v < world.sizeX; v++) if (OPAQUE[world.getBlock(v, y, z)]) extend(rows.x, ix, v);
  }
  if (rows.z[2 * iz] === z || rows.z[2 * iz + 1] === z) {
    rows.z[2 * iz] = RAY_NONE[0]; rows.z[2 * iz + 1] = RAY_NONE[1];
    for (let v = 0; v < world.sizeZ; v++) if (OPAQUE[world.getBlock(x, y, v)]) extend(rows.z, iz, v);
  }
}

// ---- Far-terrain summaries (render/lodRenderer.js) ----
// Columns of LOD_CELL x LOD_CELL blocks; a block layer of one counts as
// filled when at least LOD_FILL of its 16 blocks are solid (or liquid). Each
// chunk column has 4x4 cell columns, each a list of vertical runs of filled
// layers with the colour of their sky-facing top and of the rest.
export const LOD_CELL = 4, LOD_FILL = 7;
const PER = CHUNK_SIZE / LOD_CELL;
const PALETTE = new Uint8Array(256 * 4);
for (let id = 1; id < 256; id++) {
  const def = getBlockDef(id);
  if (!def || def.shape === 'plant' || def.shape === 'torch') continue;
  if (!def.solid && !isWater(id) && !isLava(id)) continue;
  const hex = def.color ?? 0x808080;
  PALETTE.set([1, (hex >> 16) & 255, (hex >> 8) & 255, hex & 255], id * 4);
}

// -> 16 cell columns (index lx + PER * lz), each [{ y0, y1, top: [r,g,b], body: [r,g,b] }]:
// vertical runs of a 4x4-block cell column, in blocks (y0 lowest, y1 highest,
// inclusive), of filled layers.
// Heights are exact so far terrain meets detailed chunks without steps. top:
// the colour of blocks open to the sky near the run's top; body: below it.
export function lodRuns(world, cx, cz) {
  const chunks = columnChunks(world, cx, cz), cells = Array.from({ length: PER * PER }, () => []);
  if (!chunks.length) return cells;
  const S = CHUNK_SIZE, y0 = chunks[0].cy * S, height = (chunks[chunks.length - 1].cy + 1) * S - y0;
  const byCy = new Map(chunks.map(c => [c.cy, c.blocks]));
  // Per cell column and block layer: solid count; colour sums of blocks open
  // above (top) and of all blocks (body).
  const count = new Uint8Array(PER * PER * height), top = new Float32Array(PER * PER * height * 4),
    body = new Float32Array(PER * PER * height * 4);
  for (const { cy, blocks } of chunks) {
    const above = byCy.get(cy + 1);
    for (let ly = 0; ly < S; ly++) {
      const y = cy * S + ly - y0;
      for (let lz = 0; lz < S; lz++) for (let lx = 0; lx < S; lx++) {
        const id = blocks[lx + S * (lz + S * ly)];
        if (!id || !PALETTE[id * 4]) continue;
        const up = ly < S - 1 ? blocks[lx + S * (lz + S * (ly + 1))] : above ? above[lx + S * lz] : 0;
        const k = (lx >> 2) + PER * (lz >> 2), cell = k * height + y, c = cell * 4, p = id * 4;
        count[cell]++;
        const sums = up && PALETTE[up * 4] ? body : top;
        sums[c] += PALETTE[p + 1]; sums[c + 1] += PALETTE[p + 2]; sums[c + 2] += PALETTE[p + 3]; sums[c + 3]++;
        if (sums === top) { body[c] += PALETTE[p + 1]; body[c + 1] += PALETTE[p + 2]; body[c + 2] += PALETTE[p + 3]; body[c + 3]++; }
      }
    }
  }
  const average = (sums, k, from, to) => {
    let r = 0, g = 0, b = 0, w = 0;
    for (let y = from; y <= to; y++) { const c = (k * height + y) * 4; r += sums[c]; g += sums[c + 1]; b += sums[c + 2]; w += sums[c + 3]; }
    return w ? [r / w, g / w, b / w].map(Math.round) : null;
  };
  for (let k = 0; k < PER * PER; k++) {
    let hi = -1;
    for (let y = height - 1; y >= -1; y--) {
      const filled = y >= 0 && count[k * height + y] >= LOD_FILL;
      if (filled && hi < 0) hi = y;
      if (filled || hi < 0) continue;
      const lo = y + 1;
      const bodyColor = average(body, k, lo, Math.max(lo, hi - 1)) ?? average(body, k, lo, hi);
      const topColor = average(top, k, Math.max(lo, hi - 2), Math.min(height - 1, hi + 1)) ?? bodyColor;
      cells[k].push({ y0: y0 + lo, y1: y0 + hi, top: topColor, body: bodyColor });
      hi = -1;
    }
  }
  return cells;
}

// LOD payload: u32 count, then per column i32 cx, i32 cz and its 16 cell
// columns: u8 runs, per run i16 y0, i16 y1 (blocks), 3 x u8 top, 3 x u8 body.
export function encodeLodColumn(cx, cz, cells) {
  const out = new Bytes(256);
  out.i32(cx); out.i32(cz);
  for (const runs of cells) {
    out.u8(Math.min(255, runs.length));
    for (const r of runs.slice(0, 255)) { out.i16(r.y0); out.i16(r.y1); for (const v of r.top) out.u8(v); for (const v of r.body) out.u8(v); }
  }
  return out.done();
}
export function joinLod(parts) {
  let size = 4; for (const p of parts) size += p.length;
  const out = new Uint8Array(size); new DataView(out.buffer).setUint32(0, parts.length, true);
  let n = 4; for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
// -> [{ cx, cz, cells }]
export function decodeLod(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true), out = [];
  let n = 4;
  for (let c = 0; c < count; c++) {
    const cx = view.getInt32(n, true), cz = view.getInt32(n + 4, true); n += 8;
    const cells = [];
    for (let k = 0; k < PER * PER; k++) {
      const runs = [], len = bytes[n++];
      for (let r = 0; r < len; r++) {
        runs.push({ y0: view.getInt16(n, true), y1: view.getInt16(n + 2, true),
          top: [bytes[n + 4], bytes[n + 5], bytes[n + 6]], body: [bytes[n + 7], bytes[n + 8], bytes[n + 9]] });
        n += 10;
      }
      cells.push(runs);
    }
    out.push({ cx, cz, cells });
  }
  return out;
}

// The opaque rows of the whole world, scanned once (the server keeps them
// up to date with addOpaque/rescanRows).
export function scanRows(world) {
  const rows = emptyRows(world), S = CHUNK_SIZE;
  for (const chunk of world.chunks.values()) {
    const b = chunk.blocks, x0 = chunk.cx * S, y0 = chunk.cy * S, z0 = chunk.cz * S;
    for (let ly = 0; ly < S; ly++) {
      const y = y0 + ly;
      if (y < world.minY || y >= world.sizeY) continue;
      // Each row of the chunk extends the world row once, with its own first
      // and last opaque cell.
      for (let lz = 0; lz < S; lz++) {
        let first = -1, last = -1;
        for (let lx = 0; lx < S; lx++) if (OPAQUE[b[lx + S * (lz + S * ly)]]) { if (first < 0) first = lx; last = lx; }
        if (first >= 0) { addOpaque(world, rows, x0 + first, y, z0 + lz); addOpaque(world, rows, x0 + last, y, z0 + lz); }
      }
      for (let lx = 0; lx < S; lx++) {
        let first = -1, last = -1;
        for (let lz = 0; lz < S; lz++) if (OPAQUE[b[lx + S * (lz + S * ly)]]) { if (first < 0) first = lz; last = lz; }
        if (first >= 0) { addOpaque(world, rows, x0 + lx, y, z0 + first); addOpaque(world, rows, x0 + lx, y, z0 + last); }
      }
    }
  }
  return rows;
}

// Frame helpers: a kind byte, then the payload.
export function frame(kind, payload) {
  const out = new Uint8Array(payload.length + 1);
  out[0] = kind; out.set(payload, 1);
  return out;
}
