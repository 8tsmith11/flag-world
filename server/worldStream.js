// Sends the world to clients (shared/worldStream.js has the formats; the
// connection flow is in PROTOCOL.md). Before each welcome a client gets the
// generator's metadata (packed once, right after generation, so it is what
// a client generating the world itself would have had), the horizontal
// light-ray table and the far-terrain summary of every chunk column (which
// doubles as the column index). Clients then ask for the chunk columns they
// need (C2S.CHUNK_REQUEST) and get them as they are now. Edits keep the ray
// table exact here; far-terrain summaries of edited columns are rebuilt and
// broadcast every LOD_FLUSH_TICKS.
import zlib from 'node:zlib';
import { pack } from '../shared/pack.js';
import { getBlockDef } from '../shared/blocks.js';
import { TICK_RATE, FAR_TERRAIN } from '../shared/config.js';
import { FRAME, worldMeta, columnIndex, encodeColumns, lodRuns, encodeLodColumn, joinLod,
  scanRows, addOpaque, rescanRows, frame, lodRelevantChange, recordLodEdit } from '../shared/worldStream.js';

// Columns per request, and how often edited columns' summaries go out.
export const MAX_REQUEST_COLUMNS = 32;
const LOD_FLUSH_TICKS = Math.max(1, Math.round(FAR_TERRAIN.editMs / 1000 * TICK_RATE));
const deflate = (bytes) => zlib.deflateSync(bytes, { level: 1 });

export class WorldStreamer {
  // Call right after generation, before anything changes the world.
  constructor(world) {
    this.world = world;
    this.info = frame(FRAME.WORLD_INFO, deflate(pack(worldMeta(world))));
    this.edits = new Map();
  }

  // After saved changes are applied: the ray table and every column's summary.
  prepare(changes = []) {
    const w = this.world;
    for (const { x, y, z, id } of changes) recordLodEdit(this.edits, x, y, z, id);
    this.rows = scanRows(w);
    this.lod = new Map();
    const index = columnIndex(w);
    for (let i = 0; i < index.length; i += 2) this.refreshLod(index[i], index[i + 1]);
    this.dirty = new Set();
    this.lastFlush = 0;
  }

  refreshLod(cx, cz) {
    const key = cx + ',' + cz;
    this.lod.set(key, encodeLodColumn(cx, cz, lodRuns(this.world, cx, cz, this.edits.get(key))));
  }

  changed(x, y, z, id, oldId) {
    if (!this.rows) return;
    const opaque = getBlockDef(id).lightOpaque, was = getBlockDef(oldId).lightOpaque;
    if (opaque && !was) addOpaque(this.world, this.rows, x, y, z);
    else if (was && !opaque) rescanRows(this.world, this.rows, x, y, z);
    const key = recordLodEdit(this.edits, x, y, z, id);
    if (!this.lod.has(key) || lodRelevantChange(id, oldId)) this.dirty.add(key);
  }

  // Everything a client needs before its welcome, in order.
  sendWorld(socket) {
    if (socket?.readyState !== 1) return;
    socket.send(this.info);
    socket.send(frame(FRAME.RAYS, deflate(pack(this.rows))));
    socket.send(frame(FRAME.LOD, deflate(joinLod([...this.lod.values()]))));
  }

  // msg.columns: [cx, cz, cx, cz, ...]; answered with their current chunks.
  request(socket, msg) {
    if (socket?.readyState !== 1 || !Array.isArray(msg.columns)) return;
    const columns = [];
    for (let i = 0; i + 1 < msg.columns.length && columns.length < MAX_REQUEST_COLUMNS; i += 2) {
      const cx = msg.columns[i], cz = msg.columns[i + 1];
      if (Number.isInteger(cx) && Number.isInteger(cz)) columns.push([cx, cz]);
    }
    if (columns.length) socket.send(frame(FRAME.COLUMNS, encodeColumns(this.world, columns)));
  }

  // Edited columns' new summaries, to every player.
  flush(tick, sockets) {
    if (!this.dirty?.size || tick - this.lastFlush < LOD_FLUSH_TICKS) return;
    this.lastFlush = tick;
    const parts = [];
    const deadline = performance.now() + 4;
    for (const key of this.dirty) {
      const [cx, cz] = key.split(',').map(Number);
      this.refreshLod(cx, cz);
      parts.push(this.lod.get(key));
      this.dirty.delete(key);
      if (performance.now() >= deadline) {
        if (this.dirty.size) this.lastFlush = tick - LOD_FLUSH_TICKS + 1;
        break;
      }
    }
    const data = frame(FRAME.LOD, deflate(joinLod(parts)));
    for (const socket of sockets) if (socket?.readyState === 1) socket.send(data);
  }
}
