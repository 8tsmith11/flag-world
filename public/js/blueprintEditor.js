// The Blueprint Workbench's full-screen editor (opened from the workbench's
// Editor tab). It edits a copy of the Blueprint in the workbench (or a blank
// one) one horizontal layer at a time on a grid, with a 3D view beside it;
// saving sends the workbench's 'edit' control, which makes a new Blueprint
// (a new id; the one in the workbench is untouched) and costs what saving a
// capture costs.
//
// Tools: paint, erase, eyedropper, rectangle fill and rotate (turns one
// block's facing). Whole-blueprint: resize, shift, rotate, mirror, name, tip,
// "clear empty space", undo and redo. The palette is the block types already
// in the blueprint plus the ones the player holds (creative with infinite
// items: every block); the server makes the same check on saving
// (editProblem in shared/blueprintEdit.js). Warnings list what wouldn't
// build well (blueprintWarnings).
import { BLOCK, getBlockDef, isDoor, doorState, doorBlock, isLadder, ladderFacing, blockBase, FACED, FACING_DIRS } from '/shared/blocks.js';
import { getItemDef } from '/shared/items.js';
import { signalInfo } from '/shared/signals.js';
import { BLUEPRINT } from '/shared/config.js';
import { BLUEPRINT_SAVE_COST } from '/shared/recipes.js';
import { cellIndex, decodeCells, encodeCells, turnBlock, blueprintName, blueprintTop } from '/shared/blueprints.js';
import { blueprintType, paletteBlock, paletteItems, typesIn, resized, shifted, turned, blueprintWarnings } from '/shared/blueprintEdit.js';
import { itemIcon } from './itemIcon.js';
import { BlueprintPreview } from './render/blueprintPreview.js';
import { drawTop } from './blueprintTops.js';

const TOOLS = [
  ['paint', 'Paint', 'Click or drag to put the chosen block (B)'],
  ['erase', 'Erase', 'Click or drag to clear cells; right click erases with any tool (X)'],
  ['pick', 'Eyedropper', 'Click a block to choose it, facing and all (I)'],
  ['rect', 'Rectangle', 'Drag a rectangle to fill it with the chosen block; right drag clears it (R)'],
  ['rotate', 'Rotate', 'Click a block to turn its facing a quarter turn (T)'],
];
const UNDO_LIMIT = 100;

function el(tag, className, text = null) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}
function button(label, onClick, title = '', className = '') {
  const b = el('button', className, label);
  b.type = 'button'; b.title = title;
  b.addEventListener('click', onClick);
  return b;
}
const hex = (color) => `#${(color ?? 0x888888).toString(16).padStart(6, '0')}`;
const itemName = (item) => getItemDef(item).name;
// The facing (0-3, FACING_DIRS) a block shows on the grid, or null.
function facingOf(id) {
  if (isDoor(id)) return doorState(id).facing;
  if (isLadder(id)) return ladderFacing(id);
  const signal = signalInfo(id);
  if (signal) return signal.attach >= 0 ? signal.attach : null;
  const { base, facing } = blockBase(id);
  return FACED[base] ? facing : null;
}

export class BlueprintEditor {
  // atlas(): the block texture atlas (for the 3D view).
  constructor(atlas) {
    this.atlas = atlas;
    this.open = false;
    this.root = null;
  }

  // source: { id, name, tip, clear, size, blocks } or null (a blank one);
  // held(): the items the player holds; infinite(): creative infinite items;
  // save(data): sends the edit; onClose().
  show({ source, held, infinite, save, onClose }) {
    if (this.open) this.close();
    this.source = source;
    this.sourceCells = source ? decodeCells(source.blocks) : null;
    this.save = save; this.onClose = onClose; this.held = held; this.infinite = infinite;
    const size = source ? [...source.size] : [5, 4, 5];
    this.state = { size, cells: this.sourceCells ? this.sourceCells.slice() : new Uint8Array(size[0] * size[1] * size[2]),
      name: source?.name ?? '', tip: source?.tip ?? '', clear: !!source?.clear };
    this.undo = []; this.redo = [];
    this.layer = 0; this.cut = true; this.tool = 'paint';
    this.selected = null;
    this.build();
    this.open = true;
    this.refreshPalette();
    this.selected = this.palette[0]?.id ?? null;
    this.refresh();
    window.addEventListener('keydown', this.onKey, true);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    window.removeEventListener('keydown', this.onKey, true);
    this.preview?.dispose(); this.preview = null;
    this.root?.remove(); this.root = null;
    this.onClose?.();
  }

  // A message from the workbench (the answer to saving).
  message(text) {
    if (!this.open || !text) return;
    this.status.textContent = text;
    this.status.className = `bp-ed-status ${/^Saved/.test(text) ? 'ok' : 'warn'}`;
  }

  onKey = (e) => {
    if (!this.open) return;
    e.stopImmediatePropagation();
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (e.code === 'Escape') { e.preventDefault(); this.close(); return; }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? this.doRedo() : this.doUndo(); return; }
    if (mod && e.code === 'KeyY') { e.preventDefault(); this.doRedo(); return; }
    if (mod) return;
    const tools = { KeyB: 'paint', KeyX: 'erase', KeyI: 'pick', KeyR: 'rect', KeyT: 'rotate' };
    if (tools[e.code]) { this.setTool(tools[e.code]); return; }
    if (e.code === 'PageUp' || e.code === 'BracketRight') this.setLayer(this.layer + 1);
    if (e.code === 'PageDown' || e.code === 'BracketLeft') this.setLayer(this.layer - 1);
  };

  // ---- Layout ----
  build() {
    const root = this.root = el('div', 'bp-editor panel');
    const top = el('div', 'bp-ed-top');
    this.nameInput = el('input', 'bp-ed-name'); this.nameInput.type = 'text';
    this.nameInput.maxLength = BLUEPRINT.maxName; this.nameInput.placeholder = 'Name';
    this.tipInput = el('input', 'bp-ed-tip'); this.tipInput.type = 'text';
    this.tipInput.maxLength = BLUEPRINT.maxTip; this.tipInput.placeholder = 'Hover tip: what it is for';
    for (const [input, key] of [[this.nameInput, 'name'], [this.tipInput, 'tip']]) {
      input.addEventListener('focus', () => this.remember());
      input.addEventListener('input', () => { this.state[key] = input.value; });
    }
    const clearLabel = el('label', 'bp-ed-clear');
    this.clearBox = el('input'); this.clearBox.type = 'checkbox';
    this.clearBox.addEventListener('change', () => { this.remember(); this.state.clear = this.clearBox.checked; });
    clearLabel.title = 'Builders also clear whatever is in the blueprint\'s empty cells (with a hammer)';
    clearLabel.append(this.clearBox, ' Clear empty space');
    this.undoButton = button('Undo', () => this.doUndo(), 'Undo (Ctrl+Z)');
    this.redoButton = button('Redo', () => this.doRedo(), 'Redo (Ctrl+Y)');
    const cost = BLUEPRINT_SAVE_COST.map(({ item, count }) => `${count} ${itemName(item)}`).join(', ');
    const saveButton = button('Save as new Blueprint', () => this.doSave(), `Makes a new Blueprint item (costs ${cost}); the one in the workbench stays as it was`, 'bp-ed-save');
    top.append(el('h2', '', 'Blueprint Editor'), this.nameInput, this.tipInput, clearLabel, this.undoButton, this.redoButton, saveButton,
      button('Close', () => this.close(), 'Close the editor (Esc); unsaved changes are lost'));

    // Left: tools and palette.
    const left = el('div', 'bp-ed-left');
    this.toolButtons = {};
    const tools = el('div', 'bp-ed-tools');
    for (const [key, label, tip] of TOOLS) tools.append(this.toolButtons[key] = button(label, () => this.setTool(key), tip));
    this.paletteEl = el('div', 'bp-ed-palette');
    this.chosen = el('div', 'bp-ed-chosen');
    left.append(el('div', 'bp-ed-label', 'Tools'), tools, el('div', 'bp-ed-label', 'Blocks'), this.chosen, this.paletteEl,
      el('p', 'bp-ed-note', 'Blocks you hold, and the ones already in the blueprint. Saving checks that every new kind of block is one you hold.'));

    // Middle: the layer grid.
    const middle = el('div', 'bp-ed-middle');
    const layerRow = el('div', 'bp-ed-row');
    this.layerText = el('span', 'bp-ed-layer');
    const cutLabel = el('label', '');
    this.cutBox = el('input'); this.cutBox.type = 'checkbox'; this.cutBox.checked = this.cut;
    this.cutBox.addEventListener('change', () => { this.cut = this.cutBox.checked; this.refresh(); });
    cutLabel.title = 'Leave the layers above this one out of the 3D view';
    cutLabel.append(this.cutBox, ' Hide layers above');
    layerRow.append(button('▼', () => this.setLayer(this.layer - 1), 'Layer down (PageDown or [)'), this.layerText,
      button('▲', () => this.setLayer(this.layer + 1), 'Layer up (PageUp or ])'), cutLabel);
    this.grid = el('canvas', 'bp-ed-grid');
    this.hover = el('div', 'bp-ed-hover', '');
    middle.append(layerRow, this.grid, this.hover);
    this.gridEvents();

    // Right: 3D view, whole-blueprint operations, warnings.
    const right = el('div', 'bp-ed-right');
    const view = el('canvas', 'bp-ed-view');
    view.title = 'Drag to turn, wheel to zoom';
    const sizeRow = el('div', 'bp-ed-row');
    this.sizeInputs = ['W', 'H', 'D'].map((label, i) => {
      const input = el('input', 'bp-ed-size'); input.type = 'number'; input.min = 1; input.max = BLUEPRINT.maxSize;
      input.title = ['Width (west to east)', 'Height', 'Depth (north to south)'][i];
      sizeRow.append(el('span', '', label), input);
      return input;
    });
    sizeRow.append(button('Resize', () => this.doResize(), `Change the size (1 to ${BLUEPRINT.maxSize} each way), keeping the north-west bottom corner`));
    const shiftRow = el('div', 'bp-ed-row');
    shiftRow.append(el('span', 'bp-ed-label', 'Shift'), ...[['W', -1, 0, 0], ['E', 1, 0, 0], ['N', 0, 0, -1], ['S', 0, 0, 1], ['Down', 0, -1, 0], ['Up', 0, 1, 0]]
      .map(([label, dx, dy, dz]) => button(label, () => this.apply(shifted(this.state.size, this.state.cells, dx, dy, dz)),
        'Move every block one cell; blocks moved out of the box are lost')));
    const turnRow = el('div', 'bp-ed-row');
    turnRow.append(button('⟳ Rotate', () => this.apply(turned(this.state.size, this.state.cells, 1, false)), 'Turn the whole blueprint a quarter turn clockwise'),
      button('Mirror', () => this.apply(turned(this.state.size, this.state.cells, 0, true)), 'Flip the whole blueprint west to east'),
      button('Clear all', () => this.apply({ size: this.state.size, cells: new Uint8Array(this.state.cells.length) }), 'Empty every cell'));
    this.minimap = el('canvas', 'bp-ed-minimap');
    this.minimap.title = 'The whole blueprint seen from above';
    this.warnings = el('ul', 'bp-ed-warnings');
    this.status = el('div', 'bp-ed-status', '');
    right.append(view, sizeRow, shiftRow, turnRow, el('div', 'bp-ed-label', 'From above'), this.minimap, this.warnings, this.status);

    const body = el('div', 'bp-ed-body');
    body.append(left, middle, right);
    root.append(top, body);
    document.body.append(root);
    this.preview = new BlueprintPreview(view, this.atlas());
    this.nameInput.value = this.state.name; this.tipInput.value = this.state.tip; this.clearBox.checked = this.state.clear;
  }

  // ---- State ----
  snapshot() { const s = this.state; return { size: [...s.size], cells: s.cells.slice(), name: s.name, tip: s.tip, clear: s.clear }; }
  // Call before any change: it can be undone.
  remember() {
    this.undo.push(this.snapshot());
    if (this.undo.length > UNDO_LIMIT) this.undo.shift();
    this.redo = [];
    this.updateButtons();
  }
  restore(s) {
    this.state = s;
    this.nameInput.value = s.name; this.tipInput.value = s.tip; this.clearBox.checked = s.clear;
    this.refresh();
  }
  doUndo() { if (this.undo.length) { this.redo.push(this.snapshot()); this.restore(this.undo.pop()); } }
  doRedo() { if (this.redo.length) { this.undo.push(this.snapshot()); this.restore(this.redo.pop()); } }
  apply({ size, cells }) { this.remember(); this.state.size = size; this.state.cells = cells; this.refresh(); }
  doResize() {
    const next = this.sizeInputs.map((input, i) => Math.max(1, Math.min(BLUEPRINT.maxSize, Math.round(Number(input.value)) || this.state.size[i])));
    if (next.every((n, i) => n === this.state.size[i])) return;
    this.apply(resized(this.state.size, this.state.cells, next));
  }
  doSave() {
    const s = this.state;
    this.save({ source: this.source?.id ?? null, name: blueprintName(s.name), tip: s.tip, clear: s.clear, size: s.size, blocks: encodeCells(s.cells) });
    this.status.textContent = 'Saving…'; this.status.className = 'bp-ed-status';
  }
  setTool(tool) { this.tool = tool; this.updateButtons(); }
  setLayer(layer) { this.layer = Math.max(0, Math.min(this.state.size[1] - 1, layer)); this.refresh(); }
  at(x, y, z) { return this.state.cells[cellIndex(this.state.size, x, y, z)]; }
  put(x, y, z, id) {
    const [sx, sy, sz] = this.state.size;
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return;
    const old = this.at(x, y, z);
    // Doors are put and cleared a whole door at a time.
    if (isDoor(old) && id !== old) {
      const s = doorState(old), other = y + (s.upper ? -1 : 1);
      if (other >= 0 && other < sy && isDoor(this.at(x, other, z))) this.state.cells[cellIndex(this.state.size, x, other, z)] = BLOCK.AIR;
    }
    if (isDoor(id)) {
      const s = doorState(id);
      if (s.upper) { id = doorBlock(s.facing, false, false, s.reinforced); }
      if (y + 1 >= sy) return;
      this.state.cells[cellIndex(this.state.size, x, y + 1, z)] = doorBlock(s.facing, false, true, s.reinforced);
    }
    this.state.cells[cellIndex(this.state.size, x, y, z)] = id;
  }

  // ---- Palette ----
  refreshPalette() {
    const held = new Set(this.infinite() ? paletteItems() : this.held());
    const had = this.sourceCells ? typesIn(this.sourceCells) : new Set();
    const items = [...new Set([...had, ...held])].filter((item) => paletteBlock(item) !== null);
    items.sort((a, b) => itemName(a).localeCompare(itemName(b)));
    this.palette = items.map((item) => ({ item, id: paletteBlock(item), held: held.has(item) }));
    this.paletteEl.replaceChildren(...this.palette.map(({ item, id, held: own }) => {
      const b = button('', () => { this.selected = id; if (this.tool !== 'rect') this.setTool('paint'); this.updatePalette(); },
        `${itemName(item)}${own ? '' : ' (already in the blueprint)'}`, 'bp-ed-block');
      b.append(itemIcon(item)); b.dataset.item = item;
      return b;
    }));
  }
  updatePalette() {
    const type = this.selected === null ? null : blueprintType(this.selected);
    for (const b of this.paletteEl.children) b.classList.toggle('selected', Number(b.dataset.item) === type);
    this.chosen.replaceChildren(...(type === null ? [el('span', 'bp-ed-note', 'Nothing chosen')]
      : [itemIcon(type), el('span', '', getBlockDef(this.selected).name)]));
  }
  updateButtons() {
    for (const [key, b] of Object.entries(this.toolButtons ?? {})) b.classList.toggle('selected', key === this.tool);
    if (this.undoButton) { this.undoButton.disabled = !this.undo.length; this.redoButton.disabled = !this.redo.length; }
  }

  // ---- Grid ----
  cellAt(e) {
    const r = this.grid.getBoundingClientRect(), [sx, , sz] = this.state.size;
    const x = Math.floor((e.clientX - r.left - this.gridOffset.x) / this.cellPx), z = Math.floor((e.clientY - r.top - this.gridOffset.y) / this.cellPx);
    return x >= 0 && z >= 0 && x < sx && z < sz ? { x, z } : null;
  }
  gridEvents() {
    const g = this.grid;
    g.addEventListener('contextmenu', (e) => e.preventDefault());
    g.addEventListener('pointerdown', (e) => {
      const c = this.cellAt(e);
      if (!c) return;
      g.setPointerCapture(e.pointerId);
      const erase = e.button === 2;
      const tool = erase && this.tool !== 'rect' ? 'erase' : this.tool;
      if (tool === 'pick') {
        let id = this.at(c.x, this.layer, c.z);
        if (isDoor(id) && doorState(id).upper) { const s = doorState(id); id = doorBlock(s.facing, false, false, s.reinforced); }
        if (id !== BLOCK.AIR) { this.selected = id; this.setTool('paint'); this.updatePalette(); }
        return;
      }
      this.remember();
      if (tool === 'rotate') {
        const id = this.at(c.x, this.layer, c.z);
        if (id === BLOCK.AIR) return;
        if (isDoor(id)) {
          const s = doorState(id), low = s.upper ? this.layer - 1 : this.layer;
          this.put(c.x, low, c.z, turnBlock(doorBlock(s.facing, false, false, s.reinforced), 1, false));
        } else this.state.cells[cellIndex(this.state.size, c.x, this.layer, c.z)] = turnBlock(id, 1, false);
        this.refresh();
        return;
      }
      this.stroke = { tool, erase, from: c, to: c };
      if (tool !== 'rect') this.strokeCell(c);
      this.refresh();
    });
    g.addEventListener('pointermove', (e) => {
      const c = this.cellAt(e);
      this.hover.textContent = c ? `${c.x}, ${this.layer}, ${c.z}: ${this.blockName(this.at(c.x, this.layer, c.z))}` : '';
      if (!this.stroke || !c) return;
      if (this.stroke.tool === 'rect') { this.stroke.to = c; this.drawGrid(); return; }
      this.strokeCell(c); this.refresh();
    });
    g.addEventListener('pointerup', () => {
      const s = this.stroke;
      this.stroke = null;
      if (s?.tool === 'rect') {
        const id = s.erase ? BLOCK.AIR : this.selected ?? BLOCK.AIR;
        for (let x = Math.min(s.from.x, s.to.x); x <= Math.max(s.from.x, s.to.x); x++)
          for (let z = Math.min(s.from.z, s.to.z); z <= Math.max(s.from.z, s.to.z); z++) this.put(x, this.layer, z, id);
        this.refresh();
      }
    });
  }
  strokeCell(c) {
    if (this.stroke.tool === 'erase') this.put(c.x, this.layer, c.z, BLOCK.AIR);
    else if (this.stroke.tool === 'paint' && this.selected !== null) this.put(c.x, this.layer, c.z, this.selected);
  }
  blockName(id) { return id === BLOCK.AIR ? 'empty' : getBlockDef(id).name; }
  drawGrid() {
    const g = this.grid, [sx, , sz] = this.state.size;
    const w = g.clientWidth, h = g.clientHeight;
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    if (g.width !== Math.round(w * ratio)) { g.width = Math.round(w * ratio); g.height = Math.round(h * ratio); }
    const ctx = g.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const px = this.cellPx = Math.max(4, Math.floor(Math.min(w / sx, h / sz)));
    const ox = Math.floor((w - px * sx) / 2), oz = Math.floor((h - px * sz) / 2);
    this.gridOffset = { x: ox, y: oz };
    ctx.fillStyle = '#1b1f27'; ctx.fillRect(ox, oz, px * sx, px * sz);
    for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
      const id = this.at(x, this.layer, z), below = this.layer > 0 ? this.at(x, this.layer - 1, z) : BLOCK.AIR;
      const cx = ox + x * px, cz = oz + z * px;
      if (id === BLOCK.AIR) {
        if (below !== BLOCK.AIR) { ctx.globalAlpha = 0.25; ctx.fillStyle = hex(getBlockDef(below).color); ctx.fillRect(cx, cz, px, px); ctx.globalAlpha = 1; }
        continue;
      }
      ctx.fillStyle = hex(getBlockDef(id).color); ctx.fillRect(cx, cz, px, px);
      const f = facingOf(id);
      if (f !== null && px >= 10) {
        const [dx, dz] = FACING_DIRS[f];
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.moveTo(cx + px / 2 + dx * px * 0.4, cz + px / 2 + dz * px * 0.4);
        ctx.lineTo(cx + px / 2 - dz * px * 0.25 - dx * px * 0.1, cz + px / 2 + dx * px * 0.25 - dz * px * 0.1);
        ctx.lineTo(cx + px / 2 + dz * px * 0.25 - dx * px * 0.1, cz + px / 2 - dx * px * 0.25 - dz * px * 0.1);
        ctx.fill();
      }
      if (isDoor(id) && doorState(id).upper && px >= 10) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillText('top', cx + 2, cz + px - 3); }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= sx; x++) { ctx.moveTo(ox + x * px + 0.5, oz); ctx.lineTo(ox + x * px + 0.5, oz + sz * px); }
    for (let z = 0; z <= sz; z++) { ctx.moveTo(ox, oz + z * px + 0.5); ctx.lineTo(ox + sx * px, oz + z * px + 0.5); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '11px sans-serif';
    ctx.fillText('N', ox + (sx * px) / 2 - 4, Math.max(11, oz - 3));
    const s = this.stroke;
    if (s?.tool === 'rect') {
      ctx.strokeStyle = s.erase ? '#ff3b30' : '#3d8bff'; ctx.lineWidth = 2;
      const x0 = Math.min(s.from.x, s.to.x), z0 = Math.min(s.from.z, s.to.z);
      ctx.strokeRect(ox + x0 * px + 1, oz + z0 * px + 1, (Math.abs(s.to.x - s.from.x) + 1) * px - 2, (Math.abs(s.to.z - s.from.z) + 1) * px - 2);
    }
  }

  // The whole blueprint from above, as tooltips and the Library show it.
  drawMinimap() {
    const m = this.minimap, [sx, , sz] = this.state.size, side = 160;
    const px = Math.max(1, Math.floor(side / Math.max(sx, sz)));
    m.width = side; m.height = side;
    const ctx = m.getContext('2d');
    ctx.clearRect(0, 0, side, side);
    const ox = Math.floor((side - sx * px) / 2), oy = Math.floor((side - sz * px) / 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.strokeRect(ox - 0.5, oy - 0.5, sx * px + 1, sz * px + 1);
    drawTop(ctx, this.state.size, blueprintTop(this.state.size, this.state.cells), px, ox, oy);
  }

  // ---- Everything that shows the state ----
  refresh() {
    if (!this.open && !this.root) return;
    const s = this.state, [sx, sy, sz] = s.size;
    this.layer = Math.min(this.layer, sy - 1);
    this.layerText.textContent = `Layer ${this.layer + 1} of ${sy}`;
    this.sizeInputs.forEach((input, i) => { if (document.activeElement !== input) input.value = s.size[i]; });
    this.updateButtons(); this.updatePalette();
    this.drawGrid();
    this.drawMinimap();
    // The 3D view rebuilds once per frame at most.
    if (!this.previewQueued) {
      this.previewQueued = true;
      requestAnimationFrame(() => { this.previewQueued = false; this.preview?.set(this.state.size, this.state.cells, this.layer, this.cut); });
    }
    const w = blueprintWarnings(s.size, s.cells), lines = [];
    if (w.unsupported) lines.push(`${w.unsupported} block${w.unsupported > 1 ? 's' : ''} (torches, levers and the like) with nothing in the blueprint to hang on: Builders wait until something holds them`);
    if (w.doorHalves) lines.push(`${w.doorHalves} door half${w.doorHalves > 1 ? 'ves' : ''} without the other half`);
    if (w.floating) lines.push(`${w.floating} block${w.floating > 1 ? 's' : ''} not joined to the bottom layer: they hang in the air unless the ground holds them`);
    this.warnings.replaceChildren(...lines.map((text) => el('li', '', text)));
    if (!s.cells.some((id) => id !== BLOCK.AIR)) this.warnings.append(el('li', '', 'The blueprint is empty'));
    this.root.querySelector('.bp-ed-top h2').title = `${sx}×${sy}×${sz}`;
  }
}
