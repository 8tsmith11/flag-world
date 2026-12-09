// Blueprints seen from above: each column's highest block in its color,
// darker the lower it is, with a shadow where a taller neighbour stands to
// the north or west. Pictures are cached by blueprint id (a blueprint never
// changes); the server sends the data for an id once asked
// (C2S/S2C blueprintTop, BlueprintSystem.topView), and a client that has
// the cells (the workbench's own Blueprint) makes it itself. Used by
// Blueprint tooltips, the workbench's Library and Build tabs, and the
// editor's minimap (drawn live from its cells instead).
import { BLOCK, getBlockDef } from '/shared/blocks.js';
import { blueprintTop, decodeCells } from '/shared/blueprints.js';
import { C2S } from '/shared/protocol.js';

const images = new Map(), waiting = new Map();
let send = null;
export function connectTops(fn) { send = fn; }

// Draws data (blueprintTop) into a 2D context, px pixels per column, at (ox, oy).
export function drawTop(ctx, size, top, px, ox = 0, oy = 0) {
  const [sx, sy, sz] = size, n = sx * sz;
  const height = (x, z) => x < 0 || z < 0 || x >= sx || z >= sz ? 0 : top[n + x + sx * z];
  for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const id = top[x + sx * z], h = top[n + x + sx * z];
    if (id === BLOCK.AIR || !h) continue;
    const color = getBlockDef(id).color ?? 0x888888;
    let shade = 0.55 + 0.45 * (h / sy);
    if (height(x, z - 1) > h || height(x - 1, z) > h) shade *= 0.75;
    const r = Math.round(((color >> 16) & 255) * shade), g = Math.round(((color >> 8) & 255) * shade), b = Math.round((color & 255) * shade);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(ox + x * px, oy + z * px, px, px);
  }
}

// A data URL picture of `top`, about `target` pixels on its longer side.
function picture(size, top, target = 96) {
  const px = Math.max(2, Math.floor(target / Math.max(size[0], size[2])));
  const canvas = document.createElement('canvas');
  canvas.width = size[0] * px; canvas.height = size[2] * px;
  drawTop(canvas.getContext('2d'), size, top, px);
  return canvas.toDataURL();
}

// Remembers the picture of a blueprint whose cells this client has.
export function rememberTop(id, size, blocks) {
  if (id && !images.has(id)) images.set(id, picture(size, blueprintTop(size, decodeCells(blocks))));
}
// The server's answer to asking.
export function receiveTop(msg) {
  if (typeof msg.id !== 'string' || !Array.isArray(msg.size)) return;
  images.set(msg.id, picture(msg.size, decodeCells(msg.top)));
  for (const done of waiting.get(msg.id) ?? []) done(images.get(msg.id));
  waiting.delete(msg.id);
}
// The picture of blueprint `id` (a data URL), or null after asking for it;
// onReady(url) runs once it arrives.
export function topPicture(id, onReady) {
  if (images.has(id)) return images.get(id);
  if (!waiting.has(id)) { waiting.set(id, []); send?.({ type: C2S.BLUEPRINT_TOP, id }); }
  if (onReady) waiting.get(id).push(onReady);
  return null;
}
// An <img> of blueprint `id`, filled in now or when it arrives.
export function topImage(id, className = 'blueprint-top') {
  const img = document.createElement('img');
  img.className = className; img.alt = '';
  const url = topPicture(id, (u) => { img.src = u; img.hidden = false; });
  if (url) img.src = url; else img.hidden = true;
  return img;
}
