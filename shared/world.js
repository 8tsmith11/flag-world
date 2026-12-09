// Chunked voxel storage shared by server (authoritative copy) and client
// (local copy used for meshing and movement prediction).
//
// Chunks are sparse: a chunk only exists once a non-air block is set in it, so
// a big world that is mostly sky costs memory only where there is land.

import { CHUNK_SIZE, WORLD_SIZE_Y, VOID_Y } from './config.js';
import { BLOCK, isLiquid } from './blocks.js';
import { biomeName } from './biomes.js';

const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;
// CHUNK_SIZE is a power of two: integer coordinates use shifts and masks.
const SHIFT = Math.log2(CHUNK_SIZE), MASK = CHUNK_SIZE - 1;
if (!Number.isInteger(SHIFT)) throw new Error('CHUNK_SIZE must be a power of two');
// Chunk coordinates stay far below this, so keys are unique numbers.
const KEY_SPAN = 4096;

const LIQUID = Uint8Array.from({ length: 256 }, (_, id) => isLiquid(id) ? 1 : 0);

export function chunkKey(cx, cy, cz) {
  return cx + KEY_SPAN * (cz + KEY_SPAN * cy);
}

export class Chunk {
  constructor(cx, cy, cz) {
    this.cx = cx;
    this.cy = cy;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_VOLUME);
    // Bumped on every change; renderers compare against it to know when to remesh.
    this.version = 0;
    // Client worker fills these lazily when the chunk first enters view.
    this.light = null;
    this.skylight = null;
  }

  static index(lx, ly, lz) {
    return lx + CHUNK_SIZE * (lz + CHUNK_SIZE * ly);
  }

  get(lx, ly, lz) {
    return this.blocks[Chunk.index(lx, ly, lz)];
  }

  set(lx, ly, lz, id) {
    const i = Chunk.index(lx, ly, lz);
    if (this.liquids !== undefined) this.liquids += LIQUID[id] - LIQUID[this.blocks[i]];
    this.blocks[i] = id;
    this.version++;
  }

  // How many water and lava blocks it holds (counted the first time it's
  // asked, then kept up to date by set()).
  liquidCount() {
    if (this.liquids === undefined) {
      let n = 0;
      for (let i = 0; i < CHUNK_VOLUME; i++) n += LIQUID[this.blocks[i]];
      this.liquids = n;
    }
    return this.liquids;
  }
}

export class World {
  // Worker messages preserve maps and typed arrays, but omit prototypes.
  // Restore methods without allocating a second set of terrain/chunk buffers.
  static fromData(data) {
    const world = Object.assign(Object.create(World.prototype), data);
    // A few chunks (a mesh job's neighbourhood) are quicker to find in the map.
    world.indexChunks(world.chunks.size > 64);
    for (const chunk of world.chunks.values()) { Object.setPrototypeOf(chunk, Chunk.prototype); world.gridChunk(chunk); }
    return world;
  }

  // A dense index of the chunks inside the map (`chunks` stays the record;
  // chunks out past it, in extra regions, are only there). Not world data:
  // not cloned, encoded or saved.
  indexChunks(dense = true) {
    if (!dense) { Object.defineProperty(this, 'chunkGrid', { value: null, writable: true, configurable: true }); return; }
    const cy0 = Math.floor(this.minY / CHUNK_SIZE), cyN = Math.floor((this.sizeY - 1) / CHUNK_SIZE) - cy0 + 1;
    const nx = Math.ceil(this.sizeX / CHUNK_SIZE), nz = Math.ceil(this.sizeZ / CHUNK_SIZE);
    Object.defineProperty(this, 'chunkGrid', { value: { cy0, cyN, nx, nz, cells: new Array(nx * nz * cyN).fill(undefined) },
      writable: true, configurable: true });
  }
  gridChunk(chunk, value = chunk) {
    const g = this.chunkGrid;
    if (!g) return;
    const cy = chunk.cy - g.cy0;
    if (chunk.cx >= 0 && chunk.cx < g.nx && chunk.cz >= 0 && chunk.cz < g.nz && cy >= 0 && cy < g.cyN)
      g.cells[chunk.cx + g.nx * (chunk.cz + g.nz * cy)] = value;
  }
  // Stores or removes a chunk: always through these (or setBlock), so the
  // dense index stays in step with `chunks`.
  putChunk(chunk) {
    this.chunks.set(chunkKey(chunk.cx, chunk.cy, chunk.cz), chunk);
    this.gridChunk(chunk);
  }
  dropChunk(cx, cy, cz) {
    const key = chunkKey(cx, cy, cz), chunk = this.chunks.get(key);
    if (!chunk) return;
    this.chunks.delete(key);
    this.gridChunk(chunk, undefined);
  }

  transferables() {
    return [...new Set([
      ...[...this.chunks.values()].map(chunk => chunk.blocks.buffer),
      this.naturalBottom.buffer, this.naturalTop.buffer, this.biomeCodes.buffer,
      ...(this.regularForest ? [this.regularForest.buffer, this.ancientWeights.buffer] : []),
      ...(this.mainTerrains ?? []).map(terrain => terrain.top.buffer),
      ...(this.centralTerrain ? [this.centralTerrain.top.buffer] : []),
      ...(this.centralTerrain?.lowland ? [this.centralTerrain.lowland.buffer] : []),
    ])];
  }

  // Sizes in blocks. The world is open void below its floating island.
  constructor(seed, sizeX, sizeZ, { sizeY = WORLD_SIZE_Y, minY = VOID_Y } = {}) {
    this.seed = seed;
    this.sizeX = sizeX;
    this.sizeY = sizeY;
    this.minY = minY;
    this.voidY = minY;
    this.sizeZ = sizeZ;
    this.chunksX = Math.ceil(sizeX / CHUNK_SIZE);
    this.chunksY = Math.ceil((sizeY - minY) / CHUNK_SIZE);
    this.chunksZ = Math.ceil(sizeZ / CHUNK_SIZE);
    // Only chunks that have held a non-air block.
    this.chunks = new Map();
    this.indexChunks();
    // Keeps built by world gen: [{ cx, cz, floorY }].
    this.keeps = [];
    this.structures = [];
    this.lootChests = new Map();
    // Block-attached state (e.g. chest contents), keyed by "x,y,z".
    this.tileEntities = new Map();
    this.doorTeams = new Map();
    // Natural terrain column ranges from worldgen only. Player edits never
    // touch this mask, so bridges over the void remain exposed to eels.
    this.naturalBottom = new Int16Array(sizeX * sizeZ).fill(-32768);
    this.naturalTop = new Int16Array(sizeX * sizeZ).fill(-32768);
    this.naturalExtra = new Map();
    this.biomeCodes = new Uint8Array(sizeX * sizeZ);
    // Called with (x, y, z, id, oldId) after setBlock; used to dirty
    // neighbour meshes, broadcast, and update server simulations.
    this.onBlockChanged = null;
  }

  inBounds(x, y, z) {
    if (y < this.minY || y >= this.sizeY) return false;
    if (x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ) return true;
    return this.inExtraRegion(x, z);
  }

  // Regions out past the map that still hold blocks: the Dragon Lord's arena
  // and the Ancient Monkeys' duel arenas (extraRegions, boxes in x/z).
  inExtraRegion(x, z) {
    const box = this.dragonArena?.bounds;
    if (box && x >= box.x0 && x <= box.x1 && z >= box.z0 && z <= box.z1) return true;
    for (const b of this.extraRegions ?? []) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return true;
    return false;
  }

  recordNaturalTerrain(x, z, bottom, top) {
    if (x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) return;
    const key = x + this.sizeX * z;
    if (this.naturalTop[key] === -32768) {
      this.naturalBottom[key] = bottom;
      this.naturalTop[key] = top;
    } else {
      let extra = this.naturalExtra.get(key);
      if (!extra) this.naturalExtra.set(key, extra = []);
      extra.push(bottom, top);
    }
  }

  naturalTerrainBetween(x, z, lowerY, upperY) {
    x = Math.floor(x); z = Math.floor(z);
    if (x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) return false;
    const key = x + this.sizeX * z;
    if (this.naturalTop[key] >= lowerY && this.naturalBottom[key] <= upperY) return true;
    const extra = this.naturalExtra.get(key);
    if (extra) for (let i = 0; i < extra.length; i += 2) {
      if (extra[i + 1] >= lowerY && extra[i] <= upperY) return true;
    }
    return false;
  }

  biomeAt(x, z) {
    x = Math.floor(x); z = Math.floor(z);
    if (x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) return 'plains';
    return biomeName(this.biomeCodes[x + this.sizeX * z]);
  }

  getChunk(cx, cy, cz) {
    const g = this.chunkGrid;
    if (!g) return this.chunks.get(chunkKey(cx, cy, cz));
    const gy = cy - g.cy0;
    if (cx >= 0 && cx < g.nx && cz >= 0 && cz < g.nz && gy >= 0 && gy < g.cyN) return g.cells[cx + g.nx * (cz + g.nz * gy)];
    return this.chunks.get(chunkKey(cx, cy, cz));
  }

  // Whether any chunk within r blocks of x, y, z holds water or lava (the
  // fluid simulations skip changes nowhere near any).
  liquidNear(x, y, z, r) {
    const x0 = Math.floor((x - r) / CHUNK_SIZE), x1 = Math.floor((x + r) / CHUNK_SIZE);
    const y0 = Math.floor((y - r) / CHUNK_SIZE), y1 = Math.floor((y + r) / CHUNK_SIZE);
    const z0 = Math.floor((z - r) / CHUNK_SIZE), z1 = Math.floor((z + r) / CHUNK_SIZE);
    for (let cy = y0; cy <= y1; cy++) for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      if (this.chunks.get(chunkKey(cx, cy, cz))?.liquidCount() > 0) return true;
    }
    return false;
  }

  // Integer block coordinates. Outside the world is air (so walking off an
  // edge falls into the void).
  getBlock(x, y, z) {
    // Integer coordinates inside the map (nearly every call).
    if (this.chunkGrid && (x | 0) === x && (y | 0) === y && (z | 0) === z && x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ) {
      if (y < this.minY || y >= this.sizeY) return BLOCK.AIR;
      const g = this.chunkGrid, chunk = g.cells[(x >> SHIFT) + g.nx * ((z >> SHIFT) + g.nz * ((y >> SHIFT) - g.cy0))];
      return chunk ? chunk.blocks[(x & MASK) + CHUNK_SIZE * ((z & MASK) + CHUNK_SIZE * (y & MASK))] : BLOCK.AIR;
    }
    if (!this.inBounds(x, y, z)) return BLOCK.AIR;
    const chunk = this.getChunk(
      Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE),
    );
    return chunk ? chunk.get(x % CHUNK_SIZE, ((y % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE, z % CHUNK_SIZE) : BLOCK.AIR;
  }

  // One number per cell (x fastest, then z, then y from minY).
  cellIndex(x, y, z) { return x + this.sizeX * (z + this.sizeZ * (y - this.minY)); }

  setBlock(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return false;
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    let chunk = this.getChunk(cx, cy, cz);
    if (!chunk) {
      // Air in a missing chunk is already air.
      if (id === BLOCK.AIR) return true;
      chunk = new Chunk(cx, cy, cz);
      this.putChunk(chunk);
    }
    const ly = ((y % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const oldId = chunk.get(x % CHUNK_SIZE, ly, z % CHUNK_SIZE);
    if (oldId === id) return true;
    // World generation can log the first block each written cell held
    // (goblin construction restores that terrain before it's built).
    if (this.naturalLog) {
      const key = this.cellIndex(x, y, z);
      if (!this.naturalLog.has(key)) this.naturalLog.set(key, oldId);
    }
    chunk.set(x % CHUNK_SIZE, ly, z % CHUNK_SIZE, id);
    this.onBlockChanged?.(x, y, z, id, oldId);
    return true;
  }

  // Writes y0..y1 of one column, idAt(y) giving each block (world
  // generation's fast path: one chunk lookup per chunk, not per block).
  // Drops chunks left all air (carved out after generation wrote them), so
  // nothing meshes, lights or stores them; getBlock reads air for them anyway.
  pruneEmptyChunks() {
    for (const [key, chunk] of this.chunks) {
      const blocks = chunk.blocks;
      let empty = true;
      for (let i = 0; i < blocks.length; i++) if (blocks[i]) { empty = false; break; }
      if (empty) this.dropChunk(chunk.cx, chunk.cy, chunk.cz);
    }
  }

  writeColumn(x, z, y0, y1, idAt) {
    if (this.naturalLog || this.onBlockChanged || x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) {
      for (let y = y0; y <= y1; y++) this.setBlock(x, y, z, idAt(y));
      return;
    }
    y0 = Math.max(y0, this.minY); y1 = Math.min(y1, this.sizeY - 1);
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const offset = x % CHUNK_SIZE + CHUNK_SIZE * (z % CHUNK_SIZE), layer = CHUNK_SIZE * CHUNK_SIZE;
    for (let cy = Math.floor(y0 / CHUNK_SIZE); cy * CHUNK_SIZE <= y1; cy++) {
      const base = cy * CHUNK_SIZE, from = Math.max(y0, base), to = Math.min(y1, base + CHUNK_SIZE - 1);
      let chunk = this.getChunk(cx, cy, cz);
      for (let y = from; y <= to; y++) {
        const id = idAt(y);
        if (!chunk) {
          if (id === BLOCK.AIR) continue;
          chunk = new Chunk(cx, cy, cz);
          this.putChunk(chunk);
        }
        const i = offset + layer * (y - base);
        if (chunk.blocks[i] !== id) { chunk.blocks[i] = id; chunk.version++; }
      }
    }
  }

  // Highest solid block's y in a column, or -1 if none.
  getSurfaceY(x, z, isSolid) {
    const airMatches = isSolid(BLOCK.AIR);
    if ((x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) && !this.inExtraRegion(x, z))
      return airMatches ? this.sizeY - 1 : -1;
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const offset = x % CHUNK_SIZE + CHUNK_SIZE * (z % CHUNK_SIZE);
    for (let cy = Math.floor((this.sizeY - 1) / CHUNK_SIZE); cy >= Math.floor(this.minY / CHUNK_SIZE); cy--) {
      const top = Math.min(this.sizeY - 1, (cy + 1) * CHUNK_SIZE - 1);
      const bottom = Math.max(this.minY, cy * CHUNK_SIZE);
      const chunk = this.getChunk(cx, cy, cz);
      if (!chunk) { if (airMatches) return top; continue; }
      for (let y = top; y >= bottom; y--) {
        if (isSolid(chunk.blocks[offset + CHUNK_SIZE * CHUNK_SIZE * (y - cy * CHUNK_SIZE)])) return y;
      }
    }
    return -1;
  }

  // Lowest y in a column whose block passes isSolid, at most maxY, or -1 if
  // none (missing chunks are air). Air must not pass.
  getBottomY(x, z, isSolid, maxY = this.sizeY - 1) {
    if ((x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) && !this.inExtraRegion(x, z)) return -1;
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const offset = x % CHUNK_SIZE + CHUNK_SIZE * (z % CHUNK_SIZE);
    maxY = Math.min(maxY, this.sizeY - 1);
    for (let cy = Math.floor(this.minY / CHUNK_SIZE); cy <= Math.floor(maxY / CHUNK_SIZE); cy++) {
      const chunk = this.getChunk(cx, cy, cz);
      if (!chunk) continue;
      const bottom = Math.max(this.minY, cy * CHUNK_SIZE), top = Math.min(maxY, (cy + 1) * CHUNK_SIZE - 1);
      for (let y = bottom; y <= top; y++) {
        if (isSolid(chunk.blocks[offset + CHUNK_SIZE * CHUNK_SIZE * (y - cy * CHUNK_SIZE)])) return y;
      }
    }
    return -1;
  }
}
