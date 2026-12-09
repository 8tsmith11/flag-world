// Far-distance level of detail (render/lodRenderer.js). Keeps the summary of
// every chunk column it has been given (shared/worldStream.js lodRuns: per
// 4x4-block cell column, vertical runs of filled blocks with a top and a body
// colour) and builds one mesh per region of columns from them. Every vertex
// carries its chunk column (lodColumn.xy), so the shader can hide columns
// drawn in detail. Sides on a chunk column's edge that the next column
// covers are skirts: they carry that column (lodColumn.zw) and draw only
// while it is shown in detail, so a hand-off never leaves a gap.
const CELL = 4, PER = 4;
let regionColumns = 8;
const columns = new Map(); // "cx,cz" -> cells (16 arrays of runs)

// The runs of the cell column at coarse (x, z), or none.
function runsAt(x, z) {
  const cx = Math.floor(x / PER), cz = Math.floor(z / PER), col = columns.get(cx + ',' + cz);
  return col ? col[(x - cx * PER) + PER * (z - cz * PER)] : null;
}

// The exposed stretches of [lo, hi] (blocks, inclusive) not covered by runs, top down.
function exposed(runs, lo, hi) {
  let parts = [[lo, hi]];
  if (runs) for (const r of runs) {
    const next = [];
    for (const [a, b] of parts) {
      if (r.y1 < a || r.y0 > b) { next.push([a, b]); continue; }
      if (r.y1 < b) next.push([r.y1 + 1, b]);
      if (r.y0 > a) next.push([a, r.y0 - 1]);
    }
    parts = next;
  }
  return parts;
}

const toLinear = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i));
// Sides: direction, shade, corners (unit cell), voxel light (block, sky, void).
const SIDES = [
  { dir: [-1, 0], shade: 0.8, corners: [[0, 1, 0], [0, 0, 0], [0, 1, 1], [0, 0, 1]] },
  { dir: [1, 0], shade: 0.8, corners: [[1, 1, 1], [1, 0, 1], [1, 1, 0], [1, 0, 0]] },
  { dir: [0, -1], shade: 0.7, corners: [[1, 0, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]] },
  { dir: [0, 1], shade: 0.7, corners: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]] },
];
const TOP = { shade: 1, corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]], light: [0, 1, 0] };
const BOTTOM = { shade: 0.55, corners: [[1, 0, 1], [0, 0, 1], [1, 0, 0], [0, 0, 0]], light: [0, 0.18, 1] };
const SIDE_LIGHT = [0, 0.9, 0.2];

function buildRegion({ rx, rz, sink }) {
  const positions = [], colors = [], lights = [], owners = [], indices = [];
  let ownerX = 0, ownerZ = 0, skirt = 0;
  // A quad over cell (x, z) from block y0 to y1 (inclusive), using a face's unit corners.
  const quad = (face, x, y0, y1, z, rgb, light) => {
    const base = positions.length / 3, r = LINEAR[rgb[0]] * face.shade, g = LINEAR[rgb[1]] * face.shade, b = LINEAR[rgb[2]] * face.shade;
    for (const [ox, oy, oz] of face.corners) {
      positions.push((x + ox) * CELL, (oy ? y1 + 1 : y0) - sink, (z + oz) * CELL);
      colors.push(r, g, b); lights.push(light[0], light[1], light[2]); owners.push(ownerX, Math.floor(y0 / 16), ownerZ, skirt);
    }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };
  for (let ccz = rz * regionColumns; ccz < (rz + 1) * regionColumns; ccz++)
    for (let ccx = rx * regionColumns; ccx < (rx + 1) * regionColumns; ccx++) {
      const col = columns.get(ccx + ',' + ccz);
      if (!col) continue;
      ownerX = ccx; ownerZ = ccz;
      for (let lz = 0; lz < PER; lz++) for (let lx = 0; lx < PER; lx++) {
        const x = ccx * PER + lx, z = ccz * PER + lz;
        for (const run of col[lx + PER * lz]) {
          quad(TOP, x, run.y1, run.y1, z, run.top, TOP.light);
          quad(BOTTOM, x, run.y0, run.y0, z, run.body, BOTTOM.light);
          for (const [index, side] of SIDES.entries()) {
            const nx = lx + side.dir[0], nz = lz + side.dir[1], inside = nx >= 0 && nx < PER && nz >= 0 && nz < PER;
            const next = inside ? col[nx + PER * nz] : runsAt(x + side.dir[0], z + side.dir[1]);
            const sideOf = (a, b) => {
              // The top block's side in the top colour, the rest in the body colour.
              if (b === run.y1) { quad(side, x, b, b, z, run.top, SIDE_LIGHT); b--; }
              for (let from = a; from <= b;) {
                const hi = Math.min(b, Math.floor(from / 16) * 16 + 15);
                quad(side, x, from, hi, z, run.body, SIDE_LIGHT);
                from = hi + 1;
              }
            };
            const open = exposed(next, run.y0, run.y1);
            for (const [a, b] of open) sideOf(a, b);
            // Skirts: what the next chunk column covers, shown only while it's drawn in detail.
            if (!inside && next) {
              skirt = index + 1;
              let from = run.y0;
              for (const [a, b] of [...open].sort((p, q) => p[0] - q[0])) { if (a > from) sideOf(from, a - 1); from = b + 1; }
              if (from <= run.y1) sideOf(from, run.y1);
              skirt = 0;
            }
          }
        }
      }
    }
  const p = new Float32Array(positions), c = new Float32Array(colors), l = new Float32Array(lights), o = new Int16Array(owners);
  const index = positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  return { positions: p, colors: c, lights: l, owners: o, index };
}

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'init') { regionColumns = data.regionColumns; return; }
    if (data.type === 'columns') { for (const { cx, cz, cells } of data.columns) columns.set(cx + ',' + cz, cells); return; }
    if (data.type === 'region') {
      const mesh = buildRegion(data);
      self.postMessage({ type: 'region', key: data.key, version: data.version, ...mesh },
        [mesh.positions.buffer, mesh.colors.buffer, mesh.lights.buffer, mesh.owners.buffer, mesh.index.buffer]);
    }
  } catch (error) {
    // Only region requests are awaited; anything else just logs.
    self.postMessage({ type: data.type === 'region' ? 'error' : 'log', error: error.message, key: data.key, version: data.version });
  }
};
