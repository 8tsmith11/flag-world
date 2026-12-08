// Block texture tiles (names in shared/blockTextures.js): each drawn once on a
// 64px canvas, in the block's own base colour so distant terrain keeps its
// look. The chunk atlas (ChunkRenderer), item models and item icons all use
// these canvases, so a block looks the same everywhere.
import * as THREE from 'three';
import { gateLabelTile, GATE_LABEL_ASPECT } from '/shared/blockTextures.js';
import { SIGNAL_GATES } from '/shared/signals.js';

function ironTexture(dark = '#9d603d', light = '#e5b278', middle = '#d39b61') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#858787';
  ctx.fillRect(0, 0, 32, 32);
  let seed = 0x83f15;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 260; i++) {
    const g = Math.floor(105 + random() * 75);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(Math.floor(random() * 32), Math.floor(random() * 32), 1 + Math.floor(random() * 3), 1 + Math.floor(random() * 3));
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(random() * 30), y = Math.floor(random() * 30);
    ctx.fillStyle = i % 3 === 0 ? middle : dark;
    ctx.fillRect(x, y, 3 + Math.floor(random() * 4), 2 + Math.floor(random() * 3));
    ctx.fillStyle = light;
    ctx.fillRect(x + 1, y, 1 + Math.floor(random() * 2), 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;

  return texture;
}

function stoneBrickTexture(variant = 'plain') {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#9b9b9b';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#777777';
  for (let row = 0; row < 4; row++) {
    const y = row * 16;
    ctx.fillRect(0, y, size, 2);
    for (let x = (row % 2) * 16; x < size + 32; x += 32) {
      ctx.fillRect(x, y, 2, 16);
    }
  }
  if (variant === 'mossy') {
    ctx.fillStyle = '#62745a';
    for (let i = 0; i < 28; i++) ctx.fillRect((i * 37) % size,
      (i * 23 + 7) % size, 2 + i % 5, 1 + i % 3);
  } else if (variant === 'cracked') {
    ctx.strokeStyle = '#444847';
    ctx.lineWidth = 1;
    for (let i = 0; i < 12; i++) {
      const x = (i * 31 + 9) % size, y = (i * 17 + 5) % size;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 3, y + 4); ctx.lineTo(x + 1, y + 9); ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;

  return texture;
}

// Stone bricks bound by two iron straps with rivets (reinforced wall).
function reinforcedWallTexture() {
  const texture = stoneBrickTexture(), canvas = texture.image, ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(60,64,70,0.25)'; ctx.fillRect(0, 0, 64, 64);
  for (const y of [9, 41]) {
    ctx.fillStyle = '#3e4247'; ctx.fillRect(0, y, 64, 14);
    ctx.fillStyle = '#8d939a'; ctx.fillRect(0, y + 1, 64, 11);
    ctx.fillStyle = '#b9bfc5'; ctx.fillRect(0, y + 1, 64, 2);
    ctx.fillStyle = '#5c6167'; ctx.fillRect(0, y + 10, 64, 2);
    for (const x of [6, 26, 46]) {
      ctx.fillStyle = '#2f3236'; ctx.fillRect(x, y + 4, 5, 5);
      ctx.fillStyle = '#d6dbe0'; ctx.fillRect(x + 1, y + 4, 2, 2);
    }
  }
  ctx.fillStyle = '#7b4a2a'; ctx.fillRect(56, 23, 2, 3); ctx.fillRect(12, 55, 3, 2);
  texture.needsUpdate = true;
  return texture;
}

// Merchant depot: a banded purple-and-wood crate with a gold coin emblem on
// the sides and a hatch on top.
function depotTexture(top = false) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#4a2d14'; c.fillRect(0, 0, 64, 64);
  c.fillStyle = '#8b5a2b'; c.fillRect(3, 3, 58, 58);
  c.fillStyle = '#a8733c';
  for (let y = 5; y < 61; y += 12) c.fillRect(3, y, 58, 6);
  c.fillStyle = '#6b3d86'; c.fillRect(0, 0, 64, 5); c.fillRect(0, 59, 64, 5); c.fillRect(0, 0, 5, 64); c.fillRect(59, 0, 5, 64);
  c.fillStyle = '#b67ad6'; c.fillRect(0, 0, 64, 2); c.fillRect(0, 0, 2, 64);
  if (top) {
    c.fillStyle = '#3b2410'; c.fillRect(18, 18, 28, 28);
    c.fillStyle = '#6b3d86'; c.fillRect(20, 20, 24, 24);
    c.fillStyle = '#f2c230'; c.fillRect(29, 29, 6, 6);
  } else {
    c.fillStyle = '#9a6a0c'; c.beginPath(); c.arc(32, 32, 13, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f2c230'; c.beginPath(); c.arc(32, 32, 11, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#c8920f'; c.fillRect(29, 24, 6, 16);
    c.fillStyle = '#fff1a6'; c.fillRect(25, 25, 3, 3);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Shrine bricks: large weathered sandstone blocks with gold-inlaid seams.
function shrineBrickTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#6e6450'; c.fillRect(0, 0, 64, 64);
  for (let row = 0; row < 2; row++) for (let col = -1; col < 2; col++) {
    const x = col * 32 + (row ? 16 : 0) + 2, y = row * 32 + 2;
    c.fillStyle = (row + col) % 2 ? '#a89a7c' : '#9d9074'; c.fillRect(x, y, 28, 28);
    c.fillStyle = '#b8ab8c'; c.fillRect(x, y, 28, 3);
    c.fillStyle = '#857a62'; c.fillRect(x, y + 25, 28, 3);
  }
  c.fillStyle = '#d6b04a';
  c.fillRect(0, 31, 64, 2); c.fillRect(31, 33, 2, 31); c.fillRect(15, 0, 2, 31); c.fillRect(47, 0, 2, 31);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Tilled farmland from above: raised ridges of loose soil between darker
// furrows, in lines across the block.
function farmlandTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#5b3a22'; c.fillRect(0, 0, 64, 64);
  for (let row = 0; row < 4; row++) {
    const y = row * 16;
    c.fillStyle = '#3a2414'; c.fillRect(0, y, 64, 4);          // furrow
    c.fillStyle = '#4a2e1a'; c.fillRect(0, y + 4, 64, 2);      // its shaded edge
    c.fillStyle = '#6e4a2c'; c.fillRect(0, y + 8, 64, 4);      // ridge top
  }
  // Clods: a few specks so the ridges don't look painted.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 60; i++) { c.fillStyle = rand() < 0.5 ? '#77512f' : '#43291a'; c.fillRect(Math.floor(rand() * 64), Math.floor(rand() * 64), 2, 2); }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Natural ground (grass, dirt, stone) and the signal lamp: 64px tiles in the
// same flat-colour, pixel-speck style as the others, in the blocks' own base
// colours so distant terrain keeps its look. Specks wrap, so tiles repeat
// without seams.
function groundCanvas(base, seedValue) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d'); c.fillStyle = base; c.fillRect(0, 0, 64, 64);
  let seed = seedValue;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const speck = (color, x, y, w, h) => {
    c.fillStyle = color;
    for (const dx of [0, -64]) for (const dy of [0, -64]) c.fillRect(x + dx, y + dy, w, h);
  };
  const specks = (colors, count, [w0, w1], [h0, h1], y0 = 0, y1 = 64) => {
    for (let i = 0; i < count; i++) speck(colors[Math.floor(rand() * colors.length)], Math.floor(rand() * 64),
      y0 + Math.floor(rand() * (y1 - y0)), w0 + Math.floor(rand() * (w1 - w0 + 1)), h0 + Math.floor(rand() * (h1 - h0 + 1)));
  };
  return { canvas, c, rand, speck, specks };
}
function finishTile(canvas) {
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
function dirtSpecks(g, y0 = 0) {
  g.specks(['#7a4d2c', '#6f4527', '#99683f'], 150, [1, 3], [1, 2], y0);
  g.specks(['#a3805f', '#5e3b22'], 22, [2, 3], [2, 2], y0);
}
function dirtTexture() { const g = groundCanvas('#8a5a36', 11); dirtSpecks(g); return finishTile(g.canvas); }
function stoneTexture() {
  const g = groundCanvas('#8a8a8a', 23);
  g.specks(['#7d7d7d', '#959595', '#848484'], 120, [2, 6], [1, 4]);
  g.specks(['#a2a2a2', '#6f6f6f'], 40, [1, 2], [1, 2]);
  // A few short dark cracks.
  for (let i = 0; i < 7; i++) {
    let x = Math.floor(g.rand() * 64), y = Math.floor(g.rand() * 64);
    for (let k = 0; k < 5; k++) { g.speck('#6a6a6a', x, y, 2, 1); x += g.rand() < 0.5 ? 1 : 2; y += g.rand() < 0.6 ? 1 : 0; }
  }
  return finishTile(g.canvas);
}
function grassTopTexture() {
  const g = groundCanvas('#405f35', 37);
  g.specks(['#4b6d3e', '#36532d', '#3a5830'], 220, [1, 2], [1, 3]);
  g.specks(['#58804a', '#2f4927'], 36, [1, 1], [2, 3]);
  return finishTile(g.canvas);
}
// More natural blocks, in the same style: specks in shades of the block's own
// colour (so the average stays its colour), plus a feature or two.
function crackWalks(g, color, count, steps, w = 2) {
  for (let i = 0; i < count; i++) {
    let x = Math.floor(g.rand() * 64), y = Math.floor(g.rand() * 64), dx = g.rand() < 0.5 ? 1 : -1, dy = g.rand() < 0.5 ? 1 : -1;
    for (let k = 0; k < steps; k++) {
      g.speck(color, x, y, w, 1);
      if (g.rand() < 0.25) dx = -dx;
      if (g.rand() < 0.25) dy = -dy;
      x += g.rand() < 0.6 ? dx : 0; y += g.rand() < 0.6 ? dy : 0;
    }
  }
}
function sandTexture() {
  const g = groundCanvas('#dccf8e', 41);
  g.specks(['#d2c482', '#e6dba0', '#cbbd7a'], 260, [1, 2], [1, 2]);
  g.specks(['#b8a868', '#efe6b8', '#c4a77a'], 45, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
// Leaves: overlapping small leaves over dark gaps. Giant leaves: bigger
// leaves with a midrib.
function leavesTexture(giant = false) {
  const g = groundCanvas('#344e32', giant ? 59 : 53);
  g.specks(['#26391f', '#2a4027'], 90, [2, 4], [2, 3]);
  const colors = ['#3f5e3a', '#486b41', '#3a5636', '#33502f'];
  for (let i = 0; i < (giant ? 46 : 120); i++) {
    const x = Math.floor(g.rand() * 64), y = Math.floor(g.rand() * 64), col = colors[Math.floor(g.rand() * colors.length)];
    if (giant) {
      g.speck(col, x + 1, y, 4, 1); g.speck(col, x, y + 1, 7, 2); g.speck(col, x + 1, y + 3, 5, 1); g.speck(col, x + 2, y + 4, 2, 1);
      g.speck('#2c4428', x + 1, y + 2, 5, 1); g.speck('#5a8150', x + 1, y + 1, 2, 1);
    } else {
      g.speck(col, x, y, 3, 1); g.speck(col, x - 1, y + 1, 5, 1); g.speck(col, x, y + 2, 3, 1);
      g.speck('#55794b', x, y, 1, 1);
    }
  }
  return finishTile(g.canvas);
}
function scorchedEarthTexture() {
  const g = groundCanvas('#3a2f29', 61);
  g.specks(['#2e2520', '#463931', '#33291f'], 200, [1, 3], [1, 2]);
  g.specks(['#1c1714'], 40, [2, 3], [1, 2]);
  g.specks(['#a8492a'], 7, [1, 1], [1, 1]);
  g.specks(['#d8782f'], 3, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function basaltTexture() {
  const g = groundCanvas('#36383c', 67);
  g.specks(['#2f3135', '#3d4045', '#2a2c30'], 180, [2, 5], [1, 3]);
  g.specks(['#1f2124'], 55, [1, 2], [1, 1]);
  g.specks(['#4a4d52'], 30, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function ashTexture() {
  const g = groundCanvas('#77716e', 71);
  g.specks(['#6e6865', '#827c78', '#7b7571'], 260, [1, 2], [1, 2]);
  g.specks(['#9a948f', '#5e5855'], 50, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
// Magma: dark crust broken by glowing veins.
function magmaTexture() {
  const g = groundCanvas('#9a3a1a', 73);
  g.specks(['#6e2814', '#5a2010', '#7c2e16'], 110, [3, 7], [2, 5]);
  crackWalks(g, '#ff7a26', 12, 12);
  g.specks(['#ffc35a'], 22, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function snowTexture() {
  const g = groundCanvas('#e5f3f7', 79);
  g.specks(['#dbeaf0', '#eef8fb', '#d5e5ec'], 200, [1, 3], [1, 2]);
  g.specks(['#ffffff'], 26, [1, 1], [1, 1]);
  g.specks(['#c6dbe6'], 22, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function packedIceTexture() {
  const g = groundCanvas('#90c6e6', 83);
  g.specks(['#86bde0', '#9cd0ec', '#7fb5da'], 80, [4, 10], [1, 2]);
  crackWalks(g, '#c8e8f7', 6, 9, 1);
  g.specks(['#6ea6cf'], 22, [1, 2], [1, 1]);
  return finishTile(g.canvas);
}
// Clear ice (drawn see-through): mostly plain so it stays clear, with frost.
function iceTexture() {
  const g = groundCanvas('#a6d9f1', 89);
  g.specks(['#b4e0f4', '#9ad2ee'], 60, [3, 8], [1, 1]);
  crackWalks(g, '#e2f5fc', 4, 10, 1);
  g.specks(['#f2fbff'], 14, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
// Cobble: rounded stones in dark mortar, on a jittered grid (wrapping).
function cobbleTexture() {
  const g = groundCanvas('#55555a', 97);
  const colors = ['#7c7c80', '#6c6c70', '#86868a', '#737377'];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    const x = col * 16 + (row % 2) * 8 + Math.floor(g.rand() * 2), y = row * 16 + Math.floor(g.rand() * 2);
    const w = 12 + Math.floor(g.rand() * 3), h = 11 + Math.floor(g.rand() * 3), c = colors[Math.floor(g.rand() * colors.length)];
    g.speck(c, x + 1, y, w - 2, 1); g.speck(c, x, y + 1, w, h - 2); g.speck(c, x + 1, y + h - 1, w - 2, 1);
    g.speck('#94949a', x + 1, y + 1, w - 3, 1); g.speck('#94949a', x + 1, y + 2, 1, h - 4);
    g.speck('#5f5f64', x + 2, y + h - 2, w - 3, 1);
  }
  g.specks(['#68686c', '#808084'], 40, [1, 2], [1, 1]);
  return finishTile(g.canvas);
}
function obsidianTexture() {
  const g = groundCanvas('#19171e', 101);
  g.specks(['#141218', '#1f1c26', '#231f2b'], 160, [2, 5], [1, 3]);
  g.specks(['#4a3a66'], 20, [1, 2], [1, 1]);
  g.specks(['#6d5a8f'], 8, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
// Glow crystal: light and dark facets with bright edges.
function crystalTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#8fe8ff'; c.fillRect(0, 0, 64, 64);
  const facet = (color, points) => { c.fillStyle = color; c.beginPath(); c.moveTo(...points[0]); for (const p of points.slice(1)) c.lineTo(...p); c.closePath(); c.fill(); };
  facet('#b8f3ff', [[0, 0], [38, 0], [22, 20], [0, 28]]);
  facet('#6fd2ef', [[64, 64], [22, 64], [40, 40], [64, 30]]);
  facet('#a4eeff', [[38, 0], [64, 0], [64, 30], [40, 40], [22, 20]]);
  facet('#7ddbf5', [[0, 28], [22, 20], [40, 40], [22, 64], [0, 64]]);
  c.strokeStyle = '#e0fbff'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(38, 0); c.lineTo(22, 20); c.lineTo(0, 28); c.moveTo(22, 20); c.lineTo(40, 40); c.lineTo(64, 30); c.moveTo(40, 40); c.lineTo(22, 64); c.stroke();
  c.fillStyle = '#ffffff'; for (const [x, y] of [[12, 9], [47, 14], [30, 33], [52, 50], [9, 47]]) c.fillRect(x, y, 2, 2);
  return finishTile(canvas);
}
function meteoriteTexture() {
  const g = groundCanvas('#2b2a33', 103);
  g.specks(['#24232b', '#333240', '#2e2c37'], 170, [2, 5], [1, 3]);
  g.specks(['#18171e'], 25, [2, 3], [2, 3]);
  g.specks(['#8a8794', '#b1aebb'], 18, [1, 1], [1, 1]);
  g.specks(['#5a3a2e'], 10, [1, 2], [1, 1]);
  return finishTile(g.canvas);
}
function voidStoneTexture() {
  const g = groundCanvas('#1d1726', 107);
  g.specks(['#18121f', '#241c30', '#1f1829'], 170, [2, 5], [1, 3]);
  crackWalks(g, '#2e2340', 6, 10, 1);
  g.specks(['#5a3f86'], 18, [1, 1], [1, 1]);
  g.specks(['#8b6ccf'], 6, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function mossTexture() {
  const g = groundCanvas('#3f6b2f', 109);
  g.specks(['#386129', '#477838', '#345a27'], 260, [1, 2], [1, 3]);
  g.specks(['#56893f'], 40, [1, 1], [2, 2]);
  g.specks(['#2b4a20'], 30, [1, 2], [1, 1]);
  return finishTile(g.canvas);
}
// Ancient wise wood: gnarled bark with fissures running every way and a few
// knots, the same on every face (no rings: much of the Great Tree is seen
// from above), flecked with lichen.
function ancientWoodTexture() {
  const g = groundCanvas('#5c4b3b', 113);
  g.specks(['#534335', '#68563f', '#4b3d30'], 150, [1, 4], [1, 2]);
  // Meandering grooves, each with a lit lip, wandering in every direction.
  for (let i = 0; i < 13; i++) {
    let x = g.rand() * 64, y = g.rand() * 64, angle = g.rand() * Math.PI * 2;
    for (let k = 0; k < 26; k++) {
      const px = Math.round(x), py = Math.round(y);
      g.speck('#7a6650', px - 1, py - 1, 2, 1);
      g.speck('#2c231b', px, py, 2, 2);
      angle += (g.rand() - 0.5) * 0.9; x += Math.cos(angle); y += Math.sin(angle);
    }
  }
  for (let i = 0; i < 3; i++) {
    const x = Math.floor(g.rand() * 64), y = Math.floor(g.rand() * 64);
    g.speck('#7a6650', x - 1, y - 1, 6, 5); g.speck('#2c231b', x, y, 4, 3); g.speck('#3d3127', x + 1, y + 1, 2, 1);
  }
  // Lichen patches and a few gold flecks.
  for (let i = 0; i < 5; i++) {
    const x = Math.floor(g.rand() * 64), y = Math.floor(g.rand() * 64);
    for (let k = 0; k < 7; k++) g.speck(k % 3 ? '#8a9a5c' : '#a6b071', x + Math.floor(g.rand() * 6), y + Math.floor(g.rand() * 4), 1 + Math.floor(g.rand() * 2), 1);
  }
  g.specks(['#c8ad62'], 6, [1, 1], [1, 1]);
  return finishTile(g.canvas);
}
function ancientPlanksTexture() {
  const g = groundCanvas('#5e4733', 127);
  for (let row = 0; row < 4; row++) {
    const y = row * 16;
    g.speck(row % 2 ? '#917153' : '#89694c', 0, y + 1, 64, 14);
    g.speck('#a98a68', 0, y + 2, 64, 1);
    g.speck('#5a432f', row % 2 ? 22 : 43, y + 1, 2, 14);
    g.speck('#c8a960', row % 2 ? 25 : 46, y + 7, 1, 1);
  }
  g.specks(['#7d5f43', '#9a7b5c'], 90, [2, 5], [1, 1]);
  return finishTile(g.canvas);
}
// Signal lamp: a framed lantern block, four glass panes in an iron frame
// round a bulb. lit: the panes glow warm.
function lampTexture(lit) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#3f3a33'; c.fillRect(0, 0, 64, 64);
  c.fillStyle = '#5f5544'; c.fillRect(2, 2, 60, 60);
  c.fillStyle = '#2c2823'; c.fillRect(0, 30, 64, 4); c.fillRect(30, 0, 4, 64);
  for (const [x, y] of [[6, 6], [36, 6], [6, 36], [36, 36]]) {
    c.fillStyle = lit ? '#ffd27a' : '#4a4f52'; c.fillRect(x, y, 22, 22);
    c.fillStyle = lit ? '#fff3cf' : '#5d6468'; c.fillRect(x + 2, y + 2, 7, 3); c.fillRect(x + 2, y + 2, 3, 7);
    c.fillStyle = lit ? '#f0a845' : '#3a3e40'; c.fillRect(x, y + 19, 22, 3); c.fillRect(x + 19, y, 3, 22);
  }
  c.fillStyle = lit ? '#fffbe8' : '#77705f'; c.fillRect(26, 26, 12, 12);
  c.fillStyle = '#2c2823'; for (const [x, y] of [[2, 2], [58, 2], [2, 58], [58, 58]]) c.fillRect(x, y, 4, 4);
  c.fillStyle = '#8c8070'; for (const [x, y] of [[3, 3], [59, 3], [3, 59], [59, 59]]) c.fillRect(x, y, 1, 1);
  return finishTile(canvas);
}

// A gate's name plate: white capitals on a dark plate with a lighter rim.
// Drawn in the plate's own proportions (GATE_LABEL_ASPECT), then stretched to
// the square tile, which the plate squeezes back.
function gateLabelTexture(text) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d'), h = 64 / GATE_LABEL_ASPECT;
  c.setTransform(1, 0, 0, 64 / h, 0, 0);
  c.fillStyle = '#56565a'; c.fillRect(0, 0, 64, h);
  c.fillStyle = '#26262a'; c.fillRect(2, 2, 60, h - 4);
  let size = 17;
  c.font = `bold ${size}px sans-serif`;
  size = Math.min(size, size * 52 / c.measureText(text).width);
  c.font = `bold ${size}px sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#f4f4f4';
  c.fillText(text, 32, h / 2 + 1);
  return finishTile(canvas);
}

function basaltTempleTexture(chiseled = false) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  c.fillStyle = '#2c292e'; c.fillRect(0, 0, 64, 64);
  if (chiseled) {
    c.strokeStyle = '#514348'; c.lineWidth = 3;
    c.strokeRect(4, 4, 56, 56); c.strokeRect(11, 11, 42, 42);
    c.beginPath(); c.moveTo(32, 14); c.lineTo(50, 32); c.lineTo(32, 50);
    c.lineTo(14, 32); c.closePath(); c.stroke();
    c.fillStyle = '#8d492d'; c.fillRect(28, 28, 8, 8);
  } else {
    c.fillStyle = '#49434a';
    for (let row = 0; row < 4; row++) {
      const y = row * 16;
      c.fillRect(0, y, 64, 2);
      for (let x = row % 2 ? 16 : 0; x < 64; x += 32) c.fillRect(x, y, 2, 16);
    }
    c.fillStyle = '#211f24';
    for (let row = 0; row < 4; row++) c.fillRect(0, row * 16 + 15, 64, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  return texture;
}

function patternedTexture(kind) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (kind === 'planks') {
    ctx.fillStyle = '#75502d'; ctx.fillRect(0, 0, size, size);
    for (let row = 0; row < 4; row++) {
      const y = row * 16;
      ctx.fillStyle = row % 2 ? '#ae8350' : '#a67a47';
      ctx.fillRect(0, y + 1, size, 14);
      ctx.fillStyle = '#d1a269'; ctx.fillRect(0, y + 2, size, 1);
      ctx.fillStyle = '#684525'; ctx.fillRect((row % 2 ? 22 : 43), y + 1, 2, 14);
    }
  } else if (kind === 'woodSides') {
    ctx.fillStyle = '#76502d'; ctx.fillRect(0, 0, size, size);
    for (let stripe = 0; stripe < 15; stripe++) {
      ctx.fillStyle = stripe % 3 ? '#8e6338' : '#593a21';
      ctx.fillRect(stripe * 5, 0, 2 + stripe % 3, size);
    }
  } else if (kind === 'woodEnds') {
    ctx.fillStyle = '#a47a49'; ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#654522'; ctx.lineWidth = 2;
    for (let radius = 5; radius <= 29; radius += 5) {
      ctx.beginPath(); ctx.ellipse(32, 32, radius, radius * 0.88, 0, 0, Math.PI * 2); ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#303840'; ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 36; i++) {
      const x = (i * 37 + 11) % size, y = (i * 29 + 7) % size;
      ctx.fillStyle = i % 3 ? '#252e36' : '#49515a';
      ctx.fillRect(x, y, 2 + i % 4, 1 + i % 3);
    }
    ctx.strokeStyle = '#6da8b0'; ctx.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      const x = (i * 41 + 7) % size, y = (i * 19 + 9) % size;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 5, y + 2); ctx.lineTo(x + 3, y + 7); ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;

  return texture;
}

// Historical artwork from 6dd61a9 (also preserved in 5be99f1).
function goblinBrickTexture() {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1f1e14';
  ctx.fillRect(0, 0, size, size);
  let seed = 0x6b1e5;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const rows = [0, 8, 16, 24, 32];
  for (let row = 0; row < 4; row++) {
    const top = rows[row] + 1, bottom = rows[row + 1] - 1;
    let x = row % 2 ? -6 : 0;
    while (x < size) {
      const length = 9 + Math.floor(random() * 7);
      const r = 66 + Math.floor(random() * 22), g = 68 + Math.floor(random() * 20), b = 40 + Math.floor(random() * 12);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      // Chipped corners: each brick is inset a little differently.
      const inset = random() < 0.5 ? 1 : 0;
      ctx.fillRect(x + 1, top + inset, length - 1, bottom - top - inset + (random() < 0.3 ? 0 : 1));
      if (x < 0) ctx.fillRect(x + 1 + size, top + inset, length - 1, bottom - top - inset);
      // Darker lower edge, lighter upper edge for a rough bevel.
      ctx.fillStyle = 'rgba(20,18,10,0.45)';
      ctx.fillRect(x + 1, bottom - 1, length - 1, 1);
      ctx.fillStyle = 'rgba(150,150,100,0.25)';
      ctx.fillRect(x + 1, top + inset, length - 1, 1);
      x += length;
    }
  }
  for (let i = 0; i < 90; i++) {
    const shade = random() < 0.6 ? 'rgba(25,22,12,0.5)' : 'rgba(120,118,80,0.35)';
    ctx.fillStyle = shade;
    ctx.fillRect(Math.floor(random() * size), Math.floor(random() * size), 1, 1);
  }
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i % 2 ? '#4d6a2a' : '#3d5a24';
    ctx.fillRect(Math.floor(random() * size), rows[Math.floor(random() * 4) + 1] - 2, 2 + Math.floor(random() * 3), 1 + Math.floor(random() * 2));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}


let canvases = null;
function buildTiles() {
  const s = { ore: ironTexture(), copperOre: ironTexture('#9d4c30', '#eba36c', '#c67645'),
    tinOre: ironTexture('#788e9b', '#d9e5e8', '#a9bdc7'), bricks: stoneBrickTexture(), mossyBricks: stoneBrickTexture('mossy'),
    crackedBricks: stoneBrickTexture('cracked'), basaltBricks: basaltTempleTexture(), chiseledBasalt: basaltTempleTexture(true), planks: patternedTexture('planks'),
    woodSides: patternedTexture('woodSides'), woodEnds: patternedTexture('woodEnds'), quarry: patternedTexture('quarry') };
  s.goblinBricks = goblinBrickTexture();
  s.reinforcedWall = reinforcedWallTexture();
  s.depotSide = depotTexture(); s.depotTop = depotTexture(true);
  s.shrineBricks = shrineBrickTexture();
  s.farmland = farmlandTexture();
  s.grassTop = grassTopTexture();
  s.dirt = dirtTexture(); s.stone = stoneTexture();
  s.lamp = lampTexture(false); s.lampLit = lampTexture(true);
  Object.assign(s, { sand: sandTexture(), leaves: leavesTexture(), giantLeaves: leavesTexture(true),
    scorchedEarth: scorchedEarthTexture(), basalt: basaltTexture(), ash: ashTexture(), magma: magmaTexture(),
    snow: snowTexture(), packedIce: packedIceTexture(), ice: iceTexture(), cobble: cobbleTexture(),
    obsidian: obsidianTexture(), crystal: crystalTexture(), meteorite: meteoriteTexture(), voidStone: voidStoneTexture(),
    moss: mossTexture(), ancientWood: ancientWoodTexture(), ancientPlanks: ancientPlanksTexture() });
  for (const kind of SIGNAL_GATES) s[gateLabelTile(kind)] = gateLabelTexture(kind.toUpperCase());
  const torchCanvas=document.createElement('canvas');torchCanvas.width=torchCanvas.height=32;
  const tc=torchCanvas.getContext('2d');tc.fillStyle='#9a6837';tc.fillRect(0,0,32,32);
  tc.fillStyle='#d19a52';for(let x=0;x<32;x+=8)tc.fillRect(x,0,2,32);
  tc.fillStyle='#ffe8a0';tc.fillRect(0,0,32,6);tc.fillStyle='#ed9034';tc.fillRect(0,6,32,2);
  s.torch=new THREE.CanvasTexture(torchCanvas);
  const out = {};
  for (const [name, texture] of Object.entries(s)) { out[name] = texture.image; texture.dispose(); }
  return out;
}
// The canvas of a tile (shared; don't draw on it).
export function tileCanvas(name) {
  canvases ??= buildTiles();
  const canvas = canvases[name];
  if (!canvas) throw new Error(`No block texture tile "${name}"`);
  return canvas;
}

// A texture of one tile, for item models (cached; nearest filtering like the terrain up close).
const textures = new Map();
export function tileTexture(name) {
  let texture = textures.get(name);
  if (!texture) {
    texture = new THREE.CanvasTexture(tileCanvas(name));
    texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    textures.set(name, texture);
  }
  return texture;
}
