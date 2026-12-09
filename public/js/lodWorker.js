// Builds the streamed summaries into one indexed mesh per region.
import { CHUNK_SIZE as S, FAR_TERRAIN, LIGHTING as LIGHT } from '/shared/config.js';
import { LOD_CELL as CELL, LOD_FAMILY, lodFamily } from '/shared/worldStream.js';
import { getBlockDef } from '/shared/blocks.js';

const PER = S / CELL, EMPTY = [];
let regionColumns, palette;
const columns = new Map();
const detailColumns = new Map();
const emission = Uint8Array.from({ length: 256 }, (_, id) => getBlockDef(id).emission);
const shade = LIGHT.faceShades;
const voidLevel = LIGHT.voidLevel / LIGHT.maxLevel;
const SIDES = [
  { dir: [-1, 0], shade: shade[1], corners: [[0, 1, 0], [0, 0, 0], [0, 1, 1], [0, 0, 1]] },
  { dir: [1, 0], shade: shade[0], corners: [[1, 1, 1], [1, 0, 1], [1, 1, 0], [1, 0, 0]] },
  { dir: [0, -1], shade: shade[5], corners: [[1, 0, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]] },
  { dir: [0, 1], shade: shade[4], corners: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]] },
];
const TOP = { shade: shade[3], corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]] };
const BOTTOM = { shade: shade[2], corners: [[1, 0, 1], [0, 0, 1], [1, 0, 0], [0, 0, 0]] };
const DETAIL_FACES = [...SIDES.map(face => ({ ...face, step: [face.dir[0], 0, face.dir[1]] })),
  { ...TOP, step: [0, 1, 0] }, { ...BOTTOM, step: [0, -1, 0] }];

function setColumn(cx, cz, cells) {
  const key = cx + ',' + cz;
  columns.set(key, cells);
  const voxels = new Map(), tops = new Map();
  for (const { detail } of cells) for (const run of detail ?? EMPTY) {
    for (let y = run.y0; y <= run.y1; y++) voxels.set(y*S*S + run.p, run.id);
    tops.set(run.p, Math.max(run.y1, tops.get(run.p) ?? -Infinity));
  }
  if (voxels.size) detailColumns.set(key, { voxels, tops });
  else detailColumns.delete(key);
}

function detailAt(x, z) {
  const cx = Math.floor(x/S), cz = Math.floor(z/S);
  return [detailColumns.get(cx + ',' + cz), x - cx*S + (z - cz*S)*S];
}

// Combine exposed, coplanar rectangles of the same material and light.
// Planes stop at chunk boundaries so they can use the ordinary fade mask.
function meshDetails(cx, cz, quad) {
  const detail = detailColumns.get(cx + ',' + cz);
  if (!detail) return;
  const planes = new Map();
  for (const [index, id] of detail.voxels) {
    const y = Math.floor(index/(S*S)), p = index - y*S*S;
    const x = p % S, z = Math.floor(p/S);
    for (const [direction, face] of DETAIL_FACES.entries()) {
      const [dx,dy,dz] = face.step;
      const [other, adjacent] = detailAt(cx*S + x + dx, cz*S + z + dz);
      if (other?.voxels.has((y+dy)*S*S + adjacent)) continue;
      const sky = dy < 0 ? 0 : y + dy > (other?.tops.get(adjacent) ?? -Infinity) ? 1 : 0;
      const plane = dx ? x : dz ? z : y;
      const u = dx ? z : x, v = dy ? z : y;
      const key = [direction, plane, id, sky, Math.floor(y/S)].join(',');
      if (!planes.has(key)) planes.set(key, { face, plane, id, sky, cells: new Set() });
      planes.get(key).cells.add(u + v*S);
    }
  }
  for (const { face, plane, id, sky, cells } of planes.values()) {
    const [dx,dy] = face.step;
    const originX = cx*S, originZ = cz*S;
    for (const index of [...cells].sort((a,b) => a-b)) {
      if (!cells.has(index)) continue;
      const v = Math.floor(index / S), u = index - v*S;
      let width = 1, height = 1;
      while (u + width < S && cells.has(index + width)) width++;
      rows: while (cells.has(index + height*S)) {
        for (let i = 1; i < width; i++) if (!cells.has(index + height*S + i)) break rows;
        height++;
      }
      for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) cells.delete(index + row*S + col);
      const x = originX + (dx ? plane : u), z = originZ + (dx || dy ? (dx ? u : v) : plane);
      const lo = dy ? plane : v, hi = dy ? plane : v + height - 1;
      quad(face, x, z, dx ? 1 : width, dx ? width : dy ? height : 1, lo, hi,
        dy > 0 ? 0 : dy < 0 ? 2 : 1, id, id, 0, emission[id], sky ? (dy ? 1 : 0.9) : 0.22, voidLevel);
    }
  }
}

function cellAt(x, z) {
  const cx = Math.floor(x / PER), cz = Math.floor(z / PER);
  return columns.get(cx + ',' + cz)?.[x - cx * PER + PER * (z - cz * PER)];
}

// Runs are sorted top down. Emit the alternating open and covered spans of a
// face in one pass. Covered spans are useful only for transition skirts.
function eachSpan(runs, lo, hi, emit) {
  for (const run of runs) {
    if (run.y0 > hi) continue;
    if (run.y1 < lo) break;
    const bottom = Math.max(lo, run.y0), top = Math.min(hi, run.y1);
    if (top < hi) emit(top + 1, hi, false);
    emit(bottom, top, true);
    hi = bottom - 1;
    if (hi < lo) return;
  }
  if (hi >= lo) emit(lo, hi, false);
}

function mergeRuns(cells) {
  const ascending = cells.flatMap(c => c.runs).sort((a, b) => a.y0 - b.y0);
  const result = [];
  let current;
  for (const run of ascending) {
    if (!current || run.y0 > current.y1 + 1) {
      result.push(current = { ...run });
      continue;
    }
    if (run.y1 > current.y1) {
      const { y1, top, alternate, mix, sky, glow } = run;
      Object.assign(current, { y1, top, alternate, mix, sky, glow });
    }
  }
  return result.reverse();
}

function buildRegion({ rx, rz, coarse }) {
  const positions = [], colors = [], lights = [], owners = [], indices = [];
  const size = regionColumns * PER, x0 = rx * size, z0 = rz * size, stride = size + 2;
  const originX = x0 * CELL, originZ = z0 * CELL, scale = FAR_TERRAIN.positionScale;
  const samples = new Array(stride * stride);
  const slot = (x, z) => x + 1 + (z + 1) * stride;
  for (let z = -1; z <= size; z++) for (let x = -1; x <= size; x++) {
    const source = cellAt(x + x0, z + z0), occupied = source?.runs ?? EMPTY;
    const hasVegetation = coarse && occupied.some(run => lodFamily(run.body) !== LOD_FAMILY.TERRAIN);
    const vegetation = hasVegetation ? occupied.filter(run => lodFamily(run.body) !== LOD_FAMILY.TERRAIN) : EMPTY;
    const terrain = hasVegetation ? occupied.filter(run => lodFamily(run.body) === LOD_FAMILY.TERRAIN) : occupied;
    const trunk = coarse ? source?.features.find(f => lodFamily(f.id) === LOD_FAMILY.WOOD) : null;
    samples[slot(x,z)] = { runs:terrain,vegetation,trunk,occupied,span:1 };
  }
  // Keep fine cells along region boundaries. The opposite mesh sees the same
  // edge profile regardless of which region has switched resolution first.
  if (coarse) for (let z = 2; z < size - 2; z += 2) for (let x = 2; x < size - 2; x += 2) {
    const i = slot(x,z), slots = [i, i+1, i+stride, i+stride+1];
    const cells = slots.map(index => samples[index]);
    if (cells.some(c => !c.runs.length)) continue;
    const heights = cells.map(c => c.runs[0].y1);
    const highest = Math.max(...heights);
    if (highest - Math.min(...heights) > 1.5 * S) continue;
    // Terrain can cover an elevated neighbour after merging. Keep the
    // original ground profiles where a join would engulf a nearby trunk.
    if (cells.some(c => c.vegetation.some(run => run.y0 <= highest) || c.trunk && c.trunk.y0 + 2 <= highest)) continue;
    const runs = mergeRuns(cells);
    for (const cell of cells) {
      cell.runs = runs;
      cell.span = 2;
      cell.first = i;
      cell.occupied = cell.vegetation.length ? [...runs,...cell.vegetation].sort((a,b) => b.y1-a.y1) : runs;
    }
  }

  let cx, cz, minY = Infinity, maxY = -Infinity;
  function quad(face, x, z, width, depth, lo, hi, channel, id, alt, mix, block, sky, outside, skirt = 0) {
    const offset = (id * 3 + channel) * 3, alternate = (alt * 3 + channel) * 3;
    const base = positions.length / 3, chunkY = Math.floor(lo / S);
    minY = Math.min(minY, lo); maxY = Math.max(maxY, hi + 1);
    // Square-root encoding retains dark linear colours in one byte.
    const r = Math.round(255*Math.sqrt(palette[offset] + (palette[alternate] - palette[offset]) * mix));
    const g = Math.round(255*Math.sqrt(palette[offset+1] + (palette[alternate+1] - palette[offset+1]) * mix));
    const b = Math.round(255*Math.sqrt(palette[offset+2] + (palette[alternate+2] - palette[offset+2]) * mix));
    const shade = Math.round(face.shade*255);
    const light = Math.round(255 * Math.min(block, LIGHT.maxLevel) / LIGHT.maxLevel);
    const skyByte = Math.round(255 * sky), voidByte = Math.round(255 * outside);
    for (const [dx, dy, dz] of face.corners) {
      positions.push(Math.round((x-originX + dx*width)*scale), (dy ? hi+1 : lo)*scale, Math.round((z-originZ + dz*depth)*scale));
      colors.push(r,g,b,shade); lights.push(light, skyByte, voidByte);
      owners.push(cx, chunkY, cz, skirt);
    }
    indices.push(base, base+1, base+2, base+2, base+1, base+3);
  }

  function drawRuns(runs, span, x, z, worldX, worldZ) {
    const width = span * CELL;
    for (const run of runs) {
      const sky = run.sky / 255, mix = run.mix / 255;
      quad(TOP, worldX, worldZ, width, width, run.y1, run.y1, 0, run.top, run.alternate, mix, run.glow, sky, 0);
      quad(BOTTOM, worldX, worldZ, width, width, run.y0, run.y0, 2, run.bottom, run.bottom, 0, emission[run.bottom], 0, voidLevel);
      for (const [index, side] of SIDES.entries()) {
        const [dx,dz] = side.dir;
        const nx = x + (dx > 0 ? span : dx), nz = z + (dz > 0 ? span : dz);
        const neighbour = samples[slot(nx,nz)].occupied, acrossChunk = Math.floor(nx/PER) !== Math.floor(x/PER) || Math.floor(nz/PER) !== Math.floor(z/PER);
        const split = span === 2 && neighbour !== samples[slot(nx + Math.abs(dz),nz + Math.abs(dx))].occupied;
        for (let offset = 0; offset < (split ? 2 : 1); offset++) {
          const alongX = offset * Math.abs(dz), alongZ = offset * Math.abs(dx);
          const runs = samples[slot(nx + alongX,nz + alongZ)].occupied;
          const w = split && dz ? CELL : width, d = split && dx ? CELL : width;
          const px = worldX + alongX * CELL, pz = worldZ + alongZ * CELL;
          eachSpan(runs, run.y0, run.y1, (lo, hi, covered) => {
            if (covered && (coarse || !acrossChunk)) return;
            const skirt = covered ? index + 1 : 0;
            if (hi === run.y1) {
              quad(side, px, pz, w, d, hi, hi, 1, run.top, run.alternate, mix, run.glow, sky * 0.92, voidLevel, skirt);
              hi--;
            }
            for (; lo <= hi;) {
              const end = coarse ? hi : Math.min(hi, Math.floor(lo / S) * S + S - 1);
              const upper = Math.min(1, Math.max(0, (end - run.y1 + 12) / 12));
              const sideSky = Math.min(1, Math.max(0.18, sky * (0.52 + upper * 0.38)));
              quad(side, px, pz, w, d, lo, end, 1, run.body, run.body, 0, emission[run.body], sideSky, voidLevel, skirt);
              lo = end + 1;
            }
          });
        }
      }
    }
  }
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const worldX = (x0 + x) * CELL, worldZ = (z0 + z) * CELL;
    cx = Math.floor(worldX / S); cz = Math.floor(worldZ / S);
    const i = slot(x,z), cell = samples[i];

    // Features keep their coordinates and vertical extent at both resolutions.
    for (const f of cellAt(x + x0, z + z0)?.features ?? EMPTY) {
      const trunk = lodFamily(f.id) === LOD_FAMILY.WOOD;
      const width = coarse && !trunk ? 1.5 : 1, inset = (1 - width) / 2;
      const fx = cx * S + f.p % S + inset, fz = cz * S + Math.floor(f.p / S) + inset, glow = emission[f.id];
      quad(TOP, fx, fz, width, width, f.y1, f.y1, 0, f.id, f.id, 0, glow, 1, 0);
      for (const side of SIDES) for (let lo = f.y0; lo <= f.y1;) {
        const hi = coarse ? f.y1 : Math.min(f.y1, Math.floor(lo / S) * S + S - 1);
        quad(side, fx, fz, width, width, lo, hi, 1, f.id, f.id, 0, glow, 0.85, voidLevel);
        lo = hi + 1;
      }
    }
    if (cell.vegetation.length) drawRuns(cell.vegetation, 1, x, z, worldX, worldZ);
    if (cell.span === 1 || cell.first === i) drawRuns(cell.runs, cell.span, x, z, worldX, worldZ);
  }
  for (cz = rz * regionColumns; cz < (rz+1) * regionColumns; cz++) {
    for (cx = rx * regionColumns; cx < (rx+1) * regionColumns; cx++) meshDetails(cx, cz, quad);
  }
  const index = positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  return { positions: new Int16Array(positions), colors: new Uint8Array(colors), lights: new Uint8Array(lights),
    owners: new Int16Array(owners), index, height: [minY,maxY] };
}

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'init') { regionColumns = data.regionColumns; palette = data.palette; return; }
    if (data.type === 'columns') {
      for (const { cx, cz, cells } of data.columns) setColumn(cx, cz, cells);
      return;
    }
    if (data.type === 'region') {
      const mesh = buildRegion(data);
      self.postMessage({ key: data.key, coarse: data.coarse, ...mesh },
        [mesh.positions.buffer, mesh.colors.buffer, mesh.lights.buffer, mesh.owners.buffer, mesh.index.buffer]);
    }
  } catch (error) { self.postMessage({ error: error.message, key: data.key }); }
};
