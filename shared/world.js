// Chunked voxel storage shared by server (authoritative copy) and client
// (local copy used for meshing and movement prediction).
//
// Chunks are sparse: a chunk only exists once a non-air block is set in it, so
// a big world that is mostly sky costs memory only where there is land.

import { CHUNK_SIZE, WORLD_SIZE_Y, VOID_Y } from './config.js';
import { BLOCK } from './blocks.js';
import { biomeName } from './biomes.js';

const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;
// Chunk coordinates stay far below this, so keys are unique numbers.
const KEY_SPAN = 4096;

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
    this.blocks[Chunk.index(lx, ly, lz)] = id;
    this.version++;
  }
}

export class World {
  // Worker messages preserve maps and typed arrays, but omit prototypes.
  // Restore methods without allocating a second set of terrain/chunk buffers.
  static fromData(data) {
    const world = Object.assign(Object.create(World.prototype), data);
    for (const chunk of world.chunks.values()) Object.setPrototypeOf(chunk, Chunk.prototype);
    return world;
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
    return this.chunks.get(chunkKey(cx, cy, cz));
  }

  // Integer block coordinates. Outside the world is air (so walking off an
  // edge falls into the void).
  getBlock(x, y, z) {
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
      this.chunks.set(chunkKey(cx, cy, cz), chunk);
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
      if (empty) this.chunks.delete(key);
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
          this.chunks.set(chunkKey(cx, cy, cz), chunk);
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
}
