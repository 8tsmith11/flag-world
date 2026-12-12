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
import { CHUNK_SIZE, FAR_TERRAIN } from './config.js';
import { BLOCK, getBlockDef, isWater, isLava, isLog } from './blocks.js';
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
export const LOD_CELL = 4, LOD_FILL = 7;
const LOD_LEAF_FILL = 5;
export const LOD_FORMAT = 2;
const PER = CHUNK_SIZE / LOD_CELL;
const LOD_MATERIAL = Uint8Array.from({ length: 256 }, (_, id) => {
  const def = getBlockDef(id);
  if (isWater(id)) return BLOCK.WATER;
  if (isLava(id)) return BLOCK.LAVA;
  if (isLog(id)) return BLOCK.WOOD;
  return def.solid && def.shape !== 'plant' ? id : 0;
});
const LOD_EMISSION = Uint8Array.from({ length: 256 }, (_, id) => getBlockDef(id).emission);
const WOOD = (id) => id === BLOCK.WOOD || id === BLOCK.ANCIENT_WOOD || id === BLOCK.BRANCH;
const FOLIAGE = (id) => id === BLOCK.LEAVES || id === BLOCK.GIANT_LEAVES;
export const LOD_FAMILY = { TERRAIN: 1, WOOD: 2, FOLIAGE: 3 };
const FAMILY = Uint8Array.from(LOD_MATERIAL, id => id === 0 ? 0 : FOLIAGE(id) ? LOD_FAMILY.FOLIAGE : WOOD(id) ? LOD_FAMILY.WOOD : LOD_FAMILY.TERRAIN);
export const lodFamily = id => FAMILY[id];
const FAMILY_FALLBACK = [BLOCK.AIR, BLOCK.STONE, BLOCK.WOOD, BLOCK.LEAVES];
export const lodRelevantChange = (id, oldId) => LOD_MATERIAL[id] !== LOD_MATERIAL[oldId];

// Use the actual surface geometry for construction materials, and for
// edited solid blocks of any material. Natural stone can form either a
// hillside or a player's wall. The saved block edits distinguish the latter
// without making every exposed ridge use full voxel resolution.
const MASONRY = new Set([
  BLOCK.PLANKS, BLOCK.ANCIENT_PLANKS, BLOCK.STONE_BRICKS, BLOCK.MOSSY_STONE_BRICKS,
  BLOCK.CRACKED_STONE_BRICKS, BLOCK.BASALT_BRICKS, BLOCK.CHISELED_BASALT, BLOCK.GOBLIN_BRICKS,
  BLOCK.REINFORCED_WALL, BLOCK.SHRINE_BRICKS, BLOCK.KEEP, BLOCK.PEDESTAL, BLOCK.GLASS,
]);
const MASONRY_ID = Uint8Array.from({ length: 256 }, (_, id) => Number(MASONRY.has(id) || getBlockDef(id).shape === 'door'));

export function recordLodEdit(edits, x, y, z, id) {
  const S = CHUNK_SIZE, cx = Math.floor(x/S), cz = Math.floor(z/S);
  const key = cx + ',' + cz, voxel = y*S*S + (x-cx*S) + (z-cz*S)*S;
  const material = LOD_MATERIAL[id];
  let voxels = edits.get(key);
  if (material && !isWater(material) && !isLava(material) && !FOLIAGE(material)) {
    if (!voxels) edits.set(key, voxels = new Set());
    voxels.add(voxel);
  } else if (voxels) {
    voxels.delete(voxel);
    if (!voxels.size) edits.delete(key);
  }
  return key;
}

// Two common top materials are enough to carry the colour of a mixed surface.
// Side and bottom materials are sampled separately for soil and cliff layers.
function dominant(samples, fallback) {
  let first = fallback, second = fallback, best = 0, next = 0;
  for (const [id, count] of samples) {
    if (count > best) { second = first; next = best; first = id; best = count; }
    else if (count > next) { second = id; next = count; }
  }
  return [first, second, next ? Math.round(255 * next / (best + next)) : 0];
}
const tally = (counts, id) => counts.set(id, (counts.get(id) ?? 0) + 1);

export function lodRuns(world, cx, cz, edits) {
  const chunks = columnChunks(world, cx, cz);
  const cells = Array.from({ length: PER * PER }, () => ({ runs: [], features: [] }));
  if (!chunks.length) return cells;
  const S = CHUNK_SIZE, base = chunks[0].cy * S, height = (chunks.at(-1).cy + 1) * S - base;
  const volume = S * S, byLayer = new Array(height);
  const count = new Uint8Array(cells.length * height), opaqueTop = new Int16Array(volume).fill(-1);
  const ground = new Int16Array(volume).fill(-1);
  let plants;
  for (const { cy, blocks } of chunks) {
    for (let ly = 0; ly < S; ly++) {
      const y = cy * S + ly - base, row = blocks.subarray(ly * volume, (ly + 1) * volume);
      byLayer[y] = row;
      for (let p = 0; p < volume; p++) {
        const id = row[p];
        if (!id) continue;
        if (OPAQUE[id]) opaqueTop[p] = y;
        if (!LOD_MATERIAL[id]) continue;
        if (!MASONRY_ID[id] && OPAQUE[id] && !WOOD(id) && !FOLIAGE(id)) ground[p] = y;
        const layer = ((p % S >> 2) + PER * (p >> 6)) * height + y;
        const family = FAMILY[id];
        if (family !== LOD_FAMILY.TERRAIN) {
          plants ??= new Uint8Array(count.length * 2);
          plants[layer * 2 + family - LOD_FAMILY.WOOD]++;
        }
        count[layer]++;
      }
    }
  }
  let inDetail, preciseCount;
  for (let y = 0; y < height; y++) {
    const row = byLayer[y];
    if (!row) continue;
    for (let p = 0; p < volume; p++) {
      const id = row[p], index = y*volume+p;
      if (!LOD_MATERIAL[id] || !(MASONRY_ID[id] && y >= ground[p] || edits?.has(index + base*volume))) continue;
      if (!inDetail) {
        inDetail = new Uint8Array(volume*height);
        preciseCount = new Uint8Array(count.length);
      }
      inDetail[index] = 1;
      const cell = ((p % S >> 2) + PER * (p >> 6)) * height + y;
      const family = FAMILY[id];
      if (family !== LOD_FAMILY.TERRAIN) plants[cell * 2 + family - LOD_FAMILY.WOOD]--;
      count[cell]--; preciseCount[cell]++;
    }
  }
  // Keep a cliff's actual footprint where it shares a height with a trunk.
  // A wide ground layer there would swallow the bark on the open side.
  // Layers with edited geometry also need an exact footing at that height.
  if (inDetail || plants) for (let cell = 0; cell < count.length; cell++) {
    if (!count[cell]) continue;
    const wood = plants?.[cell*2] ?? 0, leaves = plants?.[cell*2+1] ?? 0;
    const precise = preciseCount?.[cell] ?? 0;
    const exactFooting = precise > 0 && count[cell] + precise >= LOD_FILL;
    const splitCliff = wood > 0 && count[cell] - wood - leaves >= LOD_FILL;
    if (!exactFooting && !splitCliff) continue;
    inDetail ??= new Uint8Array(volume*height);
    const k = Math.floor(cell / height), y = cell % height, row = byLayer[y], baseIndex = y*volume;
    const x0 = k % PER * LOD_CELL, z0 = Math.floor(k/PER) * LOD_CELL;
    for (let z = z0; z < z0+LOD_CELL; z++) for (let x = x0; x < x0+LOD_CELL; x++) {
      const p = x+z*S;
      const family = FAMILY[row[p]];
      if (family && (exactFooting || family === LOD_FAMILY.TERRAIN)) inDetail[baseIndex+p] = 1;
    }
    count[cell] = exactFooting ? 0 : wood + leaves;
  }
  for (let k = 0; k < cells.length; k++) {
    const { runs, features } = cells[k], fromX = (k % PER) * LOD_CELL, fromZ = Math.floor(k / PER) * LOD_CELL;
    const points = [];
    for (let z = fromZ; z < fromZ + LOD_CELL; z++) for (let x = fromX; x < fromX + LOD_CELL; x++) points.push(x + S * z);
    // A tree canopy, a broad trunk and a cliff use separate height spans.
    // Their voxels never vote together to fill a layer of stone or bark.
    const layerFamily = (y) => {
      const index = k * height + y;
      if (y < 0 || !count[index]) return 0;
      const wood = plants?.[index * 2] ?? 0, leaves = plants?.[index * 2 + 1] ?? 0;
      if (count[index] - wood - leaves >= LOD_FILL) return LOD_FAMILY.TERRAIN;
      if (wood >= LOD_FILL) return LOD_FAMILY.WOOD;
      return leaves >= LOD_LEAF_FILL ? LOD_FAMILY.FOLIAGE : 0;
    };
    const materialAt = (y, p) => LOD_MATERIAL[byLayer[y]?.[p] ?? 0];
    const at = (y, p) => inDetail?.[y*volume+p] ? 0 : materialAt(y, p);
    if (inDetail) for (const p of points) {
      for (let hi = height - 1; hi >= 0; hi--) {
        if (!inDetail[hi*volume+p]) continue;
        const id = materialAt(hi, p);
        let lo = hi;
        while (lo > 0 && inDetail[(lo-1)*volume+p] && materialAt(lo-1,p) === id) lo--;
        (cells[k].detail ??= []).push({ p, y0: base + lo, y1: base + hi, id });
        hi = lo;
      }
    }

    let hi = height - 1;
    while (hi >= 0) {
      const family = layerFamily(hi);
      if (!family) { hi--; continue; }
      let lo = hi;
      while (lo > 0 && layerFamily(lo - 1) === family) lo--;
      const upper = new Map(), middle = new Map(), lower = new Map();
      let sky = 0, exposed = 0, glow = 0;
      for (const p of points) {
        for (let top = hi; top >= Math.max(lo, hi - 2); top--) {
          const id = at(top, p);
          if (FAMILY[id] !== family || FAMILY[at(top + 1, p)] === family) continue;
          tally(upper, id);
          exposed++;
          sky += top >= opaqueTop[p] ? 1 : FAR_TERRAIN.coveredSky;
          glow = Math.max(glow, LOD_EMISSION[id]);
          break;
        }
        for (const layer of [lo, (lo + hi) >> 1, Math.max(lo, hi - 1)]) {
          const id = at(layer, p);
          if (FAMILY[id] === family) tally(middle, id);
        }
        const bottom = at(lo, p);
        if (FAMILY[bottom] === family) tally(lower, bottom);
      }
      const [body] = dominant(middle, FAMILY_FALLBACK[family]), [bottom] = dominant(lower, body);
      const [top, alternate, mix] = dominant(upper, body);
      runs.push({ y0: base + lo, y1: base + hi, top, alternate, mix, body, bottom,
        sky: exposed ? Math.round(255 * sky / exposed) : 0, glow });
      hi = lo - 1;
    }

    // Keep exact-width features from the cells the wide runs couldn't
    // represent. A trunk may stand in the gap beneath a filled leaf canopy.
    let trunk, peak;
    const surface = (runs[0]?.y1 ?? base - 1) - base;
    const crystals = [];
    const covered = (y, id) => {
      const family = layerFamily(y);
      return family === FAMILY[id] || (family === LOD_FAMILY.TERRAIN && !WOOD(id));
    };
    for (const p of points) {
      let high = height - 1;
      while (high >= 0) {
        const id = at(high, p);
        if (!id || FOLIAGE(id) || isWater(id) || isLava(id) || covered(high, id)) { high--; continue; }
        let low = high;
        while (low > 0 && !covered(low - 1, id) && at(low - 1, p) === id) low--;
        const feature = { p, y0: base + low, y1: base + high, id };
        const span = high - low + 1;
        if (LOD_EMISSION[id]) {
          crystals.push(feature);
        } else if (WOOD(id)) {
          if (span >= 2 && (!trunk || span > trunk.y1 - trunk.y0 + 1 || span === trunk.y1 - trunk.y0 + 1 && feature.y1 > trunk.y1)) trunk = feature;
        } else {
          if (high >= surface + 3 && (!peak || feature.y1 > peak.y1)) {
            // A one-block tower can alternate materials on every block.
            let foot = low;
            while (foot > 0 && !covered(foot - 1, id)) {
              const below = at(foot - 1, p);
              if (!below || WOOD(below) || FOLIAGE(below) || LOD_EMISSION[below] || isWater(below) || isLava(below)) break;
              foot--;
            }
            if (high - foot >= 2) peak = { ...feature, y0: base + foot };
          } else if (span >= 3 && (!peak || feature.y1 > peak.y1)) peak = feature;
        }
        high = low - 1;
      }
    }
    if (trunk) features.push(trunk);
    if (peak) features.push(peak);
    crystals.sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0) || b.y1 - a.y1);
    if (crystals.length) features.push(crystals[0]);
    const second = crystals.find(f => f.p !== crystals[0].p);
    if (second) features.push(second);
  }
  return cells;
}

// u32 column count, u8 version, then i32 cx/cz and 16 cells per column.
export function encodeLodColumn(cx, cz, cells) {
  const out = new Bytes(256);
  out.i32(cx); out.i32(cz);
  for (const { runs, features } of cells) {
    out.u8(Math.min(255, runs.length));
    for (const r of runs.slice(0, 255)) {
      out.i16(r.y0); out.i16(r.y1);
      for (const v of [r.top, r.alternate, r.mix, r.body, r.bottom, r.sky, r.glow]) out.u8(v);
    }
    out.u8(features.length);
    for (const f of features) { out.u8(f.p); out.i16(f.y0); out.i16(f.y1); out.u8(f.id); }
  }
  const detail = cells.flatMap(c => c.detail ?? []);
  out.u16(Math.min(65535, detail.length));
  for (const f of detail.slice(0, 65535)) { out.u8(f.p); out.i16(f.y0); out.i16(f.y1); out.u8(f.id); }
  return out.done();
}
export function joinLod(parts) {
  let size = 5; for (const p of parts) size += p.length;
  const out = new Uint8Array(size); new DataView(out.buffer).setUint32(0, parts.length, true);
  out[4] = LOD_FORMAT;
  let n = 5;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
export function decodeLod(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true), out = [];
  if (bytes[4] !== LOD_FORMAT) throw new Error('Unsupported far terrain format. Reload Flag World to get the current client.');
  let n = 5;
  for (let c = 0; c < count; c++) {
    const cx = view.getInt32(n, true), cz = view.getInt32(n + 4, true); n += 8;
    const cells = [];
    for (let k = 0; k < PER * PER; k++) {
      const runs = [], len = bytes[n++];
      for (let r = 0; r < len; r++) {
        runs.push({ y0: view.getInt16(n, true), y1: view.getInt16(n + 2, true),
          top: bytes[n + 4], alternate: bytes[n + 5], mix: bytes[n + 6], body: bytes[n + 7],
          bottom: bytes[n + 8], sky: bytes[n + 9], glow: bytes[n + 10] });
        n += 11;
      }
      const features = [], featureCount = bytes[n++];
      for (let f = 0; f < featureCount; f++) {
        features.push({ p: bytes[n], y0: view.getInt16(n + 1, true), y1: view.getInt16(n + 3, true), id: bytes[n + 5] });
        n += 6;
      }
      cells.push({ runs, features });
    }
    const detailCount = view.getUint16(n, true); n += 2;
    for (let i = 0; i < detailCount; i++) {
      const p = bytes[n], cell = (p % CHUNK_SIZE >> 2) + PER * (p >> 6);
      (cells[cell].detail ??= []).push({ p, y0: view.getInt16(n + 1, true), y1: view.getInt16(n + 3, true), id: bytes[n + 5] });
      n += 6;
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
