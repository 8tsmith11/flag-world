// The client side of world streaming (shared/worldStream.js, PROTOCOL.md).
// WorldReceiver turns the frames sent before a welcome into a World with no
// chunks yet; ChunkStream then asks for the chunk columns around the camera,
// nearest first, installs them as they arrive and drops far ones, so a
// client holds only what it draws (plus a margin), never the whole world.
import { World, Chunk, chunkKey } from '/shared/world.js';
import { CHUNK_SIZE, LIGHTING, MESH_COLUMN_REACH } from '/shared/config.js';
import { unpack } from '/shared/pack.js';
import { FRAME, decodeColumns, decodeLod } from '/shared/worldStream.js';
import { C2S } from '/shared/protocol.js';
import { TerrainPriority } from './render/terrainPriority.js';

export async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to load the world (no DecompressionStream).');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Collects WORLD_INFO, RAYS and the first LOD frame (sent before each
// welcome); world() resolves once all three are decoded.
export class WorldReceiver {
  constructor(conn) {
    this.reset();
    conn.onBinary(FRAME.WORLD_INFO, (bytes) => { this.reset(); this.info = inflate(bytes).then(unpack); });
    conn.onBinary(FRAME.RAYS, (bytes) => { this.rays = inflate(bytes).then(unpack); });
    conn.onBinary(FRAME.LOD, (bytes) => {
      const lod = inflate(bytes).then(decodeLod);
      // The first LOD frame after WORLD_INFO is the full index; later ones are
      // edits, for whoever is listening.
      if (!this.lod) this.lod = this.lodUpdates = lod;
      else {
        const full = this.lod;
        this.lodUpdates = Promise.all([this.lodUpdates, lod]).then(([, columns]) => {
          if (this.lod === full) this.onLod?.(columns);
        });
      }
    });
  }
  reset() { this.info = null; this.rays = null; this.lod = null; this.lodUpdates = null; }

  async world() {
    for (let i = 0; i < 200 && !(this.info && this.rays && this.lod); i++) await new Promise((r) => setTimeout(r, 25));
    if (!(this.info && this.rays && this.lod)) throw new Error('The server did not send the world.');
    const [meta, rows, lod] = await Promise.all([this.info, this.rays, this.lod]);
    const world = World.fromData({ ...meta, chunks: new Map() });
    world.streamed = true;
    world.lightRows = rows;
    world.lodColumns = lod;
    // Chunk columns that exist (anything else is all air).
    world.columnIndex = new Set(lod.map((c) => c.cx + ',' + c.cz));
    return world;
  }
}

// Columns asked for at once, how far past the view distance columns are
// fetched (so edge chunks have their neighbours) and when they are dropped.
const IN_FLIGHT = 64, PER_REQUEST = 16;
const FETCH_MARGIN = Math.ceil(Math.SQRT2 * MESH_COLUMN_REACH) * CHUNK_SIZE;
const DROP_MARGIN = Math.max(96, FETCH_MARGIN + LIGHTING.unloadMargin);

export class ChunkStream {
  constructor(world, conn) {
    this.world = world; this.conn = conn;
    this.loaded = new Set(); this.pending = new Set();
    this.requestTimes = new Map();
    this.priority = new TerrainPriority();
    this.onColumn = null; this.onDrop = null;
    this.radius = 0; this.from = null; this.order = [];
    this.prefetched = new Set(); this.prefetchOrder = [];
    // Columns ready for meshing and lighting: loaded, or known to be all air.
    world.columnReady = (cx, cz) => this.loaded.has(cx + ',' + cz) || !world.columnIndex.has(cx + ',' + cz);
    world.columnLoaded = (cx, cz) => this.loaded.has(cx + ',' + cz);
    conn.onBinary(FRAME.COLUMNS, (bytes) => this.receive(decodeColumns(bytes)));
  }

  // A block change in a column the index doesn't have yet: it exists now.
  noteColumn(cx, cz) {
    const key = cx + ',' + cz;
    if (!this.world.columnIndex.has(key)) { this.world.columnIndex.add(key); this.from = null; }
  }

  // A duel offer gives us time to fetch its small platform before teleporting.
  // One destination is retained, with an expiry if the offer is abandoned.
  prefetchAround(x, z, radius) {
    this.prefetched.clear(); this.prefetchOrder = [];
    const distance = (cx, cz) => Math.hypot((cx + 0.5) * CHUNK_SIZE - x, (cz + 0.5) * CHUNK_SIZE - z);
    for (let cz=Math.floor((z-radius)/CHUNK_SIZE);cz<=Math.floor((z+radius)/CHUNK_SIZE);cz++)
      for (let cx=Math.floor((x-radius)/CHUNK_SIZE);cx<=Math.floor((x+radius)/CHUNK_SIZE);cx++) {
        const key = cx + ',' + cz, d = distance(cx,cz);
        if (d > radius || !this.world.columnIndex.has(key)) continue;
        this.prefetched.add(key);
        this.prefetchOrder.push({ key, cx, cz, d });
      }
    this.prefetchOrder.sort((a,b)=>a.d-b.d);
    this.prefetchUntil = performance.now() + 15000;
    this.from = null;
  }

  receive(columns) {
    const w = this.world;
    for (const { cx, cz, chunks } of columns) {
      const key = cx + ',' + cz;
      this.pending.delete(key);
      const requested = this.requestTimes.get(key);
      if (requested !== undefined) {
        this.world.renderTimings?.record('download', performance.now() - requested);
        this.requestTimes.delete(key);
      }
      // Asked for, then left behind before it came: drop it.
      if (!this.wanted(cx, cz, this.radius + DROP_MARGIN)) continue;
      for (let cy = Math.floor(w.minY / CHUNK_SIZE); cy <= Math.floor((w.sizeY - 1) / CHUNK_SIZE); cy++) w.dropChunk(cx, cy, cz);
      const installed = chunks.map(({ cy, blocks }) => {
        const chunk = new Chunk(cx, cy, cz); chunk.blocks = blocks;
        w.putChunk(chunk);
        return chunk;
      });
      this.loaded.add(key);
      this.onColumn?.(cx, cz, installed);
    }
  }

  wanted(cx, cz, radius) {
    const p = this.position;
    return !p || this.prefetched.has(cx + ',' + cz) || Math.hypot((cx + 0.5) * CHUNK_SIZE - p.x, (cz + 0.5) * CHUNK_SIZE - p.z) <= radius;
  }

  // Columns within `radius` of (x, z) are fetched, nearest first.
  update(x, z, radius, camera) {
    this.position = { x, z };
    if (this.prefetchOrder.length && performance.now() >= this.prefetchUntil) {
      this.prefetched.clear(); this.prefetchOrder = []; this.from = null;
    }
    const priority=this.priority;
    const from = priority.update(x,z,camera) + ',' + radius;
    if (from !== this.from) {
      this.from = from; this.radius = radius;
      const reach = radius + FETCH_MARGIN;
      this.order = [...this.world.columnIndex].map((key) => {
        const [cx, cz] = key.split(',').map(Number);
        const bx=(cx+0.5)*CHUNK_SIZE,bz=(cz+0.5)*CHUNK_SIZE;
        return { key, cx, cz, d: Math.min(Math.hypot(bx-x,bz-z),Math.hypot(bx-priority.px,bz-priority.pz)), score:priority.score(bx,bz) };
      }).filter((c) => c.d <= reach).sort((a, b) => a.score - b.score);
      // Far columns go (meshes and light went sooner, ChunkRenderer).
      for (const key of [...this.loaded]) {
        const [cx, cz] = key.split(',').map(Number);
        if (this.wanted(cx, cz, radius + DROP_MARGIN)) continue;
        this.loaded.delete(key);
        for (let cy = Math.floor(this.world.minY / CHUNK_SIZE); cy <= Math.floor((this.world.sizeY - 1) / CHUNK_SIZE); cy++) this.world.dropChunk(cx, cy, cz);
        this.onDrop?.(cx, cz);
      }
    }
    if (this.pending.size >= IN_FLIGHT) return;
    const batch = [];
    const order = this.prefetchOrder.length ? this.prefetchOrder.concat(this.order) : this.order;
    for (const c of order) {
      if (this.loaded.has(c.key) || this.pending.has(c.key)) continue;
      this.pending.add(c.key); batch.push(c.cx, c.cz);
      if (this.world.renderTimings) this.requestTimes.set(c.key, performance.now());
      if (batch.length / 2 >= PER_REQUEST || this.pending.size >= IN_FLIGHT) {
        this.conn.send({ type: C2S.CHUNK_REQUEST, columns: batch.splice(0) });
        if (this.pending.size >= IN_FLIGHT) break;
      }
    }
    if (batch.length) this.conn.send({ type: C2S.CHUNK_REQUEST, columns: batch });
  }

  // [loaded, existing, meshed] columns within radius of the camera.
  progressAround(x, z, radius, detailed) {
    let got = 0, need = 0, done = 0;
    for (let cz = Math.floor((z - radius) / CHUNK_SIZE); cz <= Math.floor((z + radius) / CHUNK_SIZE); cz++)
      for (let cx = Math.floor((x - radius) / CHUNK_SIZE); cx <= Math.floor((x + radius) / CHUNK_SIZE); cx++) {
      if (Math.hypot((cx + 0.5) * CHUNK_SIZE - x, (cz + 0.5) * CHUNK_SIZE - z) > radius) continue;
      const key = cx + ',' + cz;
      if (!this.world.columnIndex.has(key)) continue;
      need++; if (this.loaded.has(key)) got++;
      if (detailed?.has(key)) done++;
    }
    return [got, need, done];
  }

  get loadedCount() { return this.loaded.size; }
}
