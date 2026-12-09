// Machine screens for the automation blocks, built into a MachineView
// (machinePanels.js): the Steam Assembler (choose a recipe and the output
// side; its output buffer slot) and the Blueprint Workbench (Capture: the
// selection box, name, tip and "clear empty space", Save and, in creative,
// Save to Library; Library; Build: the Blueprint slot and the build job;
// Editor: opens the full-screen editor, blueprintEditor.js).
// Controls go out through the view's sendAction; the Build tab's Place asks
// main.js to pick the corner in the world (mv.pickJob).
import { BLOCK } from '/shared/blocks.js';
import { getItemDef } from '/shared/items.js';
import { ITEM } from '/shared/itemIds.js';
import { turnedSize, repeatSize } from '/shared/blueprints.js';
import { RECIPES, BLUEPRINT_SAVE_COST } from '/shared/recipes.js';
import { ASSEMBLER, BLUEPRINT } from '/shared/config.js';
import { itemIcon, renderStack } from './itemIcon.js';
import { topImage, rememberTop } from './blueprintTops.js';

const name = (item) => getItemDef(item).name;
// FLUID_FACES order (server/assembler.js SIDE_NAMES).
const SIDES = ['West', 'East', 'Below', 'Above', 'North', 'South'];

function el(tag, className, text = null) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}
function button(label, onClick, className = '', title = '') {
  const b = el('button', className, label);
  b.type = 'button'; b.addEventListener('click', onClick);
  if (title) b.title = title;
  return b;
}
function chips(list) {
  const span = el('span', 'machine-recipe-part');
  list.forEach(({ item, count }, i) => {
    if (i) span.append(el('span', 'machine-plus', '+'));
    const chip = el('span', 'machine-chip');
    chip.append(itemIcon(item), el('span', 'machine-chip-count', `${count}`));
    chip.title = name(item);
    span.append(chip);
  });
  return span;
}
const costText = (cost) => cost.map(({ item, count }) => `${count} ${name(item)}`).join(', ');
function head(mv, block, title) {
  const h = el('div', 'machine-head');
  const icon = el('div', 'machine-icon'); icon.append(itemIcon(block));
  mv.status = el('span', 'machine-status');
  h.append(icon, el('h2', '', title), mv.status);
  mv.root.append(h);
}
function setStatus(mv, status) {
  mv.status.textContent = status ?? '';
  mv.status.className = `machine-status ${/^Operating/.test(status ?? '') ? 'ok' : /^Choose/.test(status ?? '') ? 'idle' : 'warn'}`;
}

export function buildAssembler(mv) {
  head(mv, BLOCK.STEAM_ASSEMBLER, 'Steam Assembler');
  mv.root.append(el('p', 'machine-about', 'Crafts the recipe you choose, again and again, from the chests, furnaces and other assemblers touching it, '
    + 'and passes what it makes to the inventory on its output side. '
    + `Each craft takes ${ASSEMBLER.craftSeconds} s and ${ASSEMBLER.steamPerCraft} steam. It runs on its own: signals don't affect it.`));
  const chosen = el('ul', 'machine-recipes');
  mv.root.append(el('h3', '', 'Recipe'), chosen);
  const search = el('input', 'assembler-search');
  search.placeholder = 'Search recipes…';
  const list = el('div', 'assembler-recipes');
  const recipes = RECIPES.filter((r) => !r.creative);
  const render = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...recipes.filter((r) => !q || name(r.output).toLowerCase().includes(q)).map((r) => {
      const b = button('', () => mv.sendAction('recipe', r.id), 'assembler-recipe', `${name(r.output)}${r.count > 1 ? ` ×${r.count}` : ''}`);
      b.append(itemIcon(r.output));
      b.classList.toggle('selected', mv.view?.recipe === r.id);
      return b;
    }));
  };
  search.addEventListener('input', render);
  search.addEventListener('keydown', (e) => e.stopPropagation());
  mv.root.append(search, list);
  const sides = el('div', 'drawbridge-row');
  const sideButtons = SIDES.map((label, i) => button(label, () => mv.sendAction('output', i), 'drawbridge-dir',
    `Pass what it makes to the inventory ${i === 2 ? 'below' : i === 3 ? 'above' : `to its ${label.toLowerCase()}`} (never used for ingredients)`));
  sides.append(el('span', '', 'Output side'), ...sideButtons);
  const buffer = mv.slot(0, 'Output', null, 'What it made, waiting for room on its output side (you can take it)', true);
  buffer.classList.add('assembler-buffer');
  mv.root.append(sides, buffer);
  const progress = el('div', 'machine-progress'); progress.append(el('div', 'fill'));
  const gauges = el('div', 'machine-gauges'), extra = el('p', 'machine-extra'), message = el('p', 'quest-message', '');
  mv.root.append(progress, gauges, extra, message,
    el('p', 'machine-needs', 'Ingredients come from every inventory touching it except the one on its output side: '
      + 'chest slots, a furnace\'s output, another assembler\'s output. Pipe steam into it from a boiler.'));
  mv.custom = (view) => {
    mv.view = view;
    setStatus(mv, view.status);
    const r = recipes.find((x) => x.id === view.recipe);
    chosen.replaceChildren(...(r ? [(() => {
      const li = el('li', 'machine-recipe');
      li.append(chips(r.inputs), el('span', 'machine-arrow', '→'), chips([{ item: r.output, count: r.count }]));
      return li;
    })()] : [el('li', 'machine-note', 'No recipe chosen')]));
    sideButtons.forEach((b, i) => b.classList.toggle('selected', view.output === i));
    if (mv.cells[0]) renderStack(mv.cells[0], view.slots?.[0] ?? null);
    progress.firstChild.style.width = `${(view.progress ?? 0) * 100}%`;
    const g = el('div', 'machine-gauge'), bar = el('div', 'machine-gauge-bar'), fill = el('div', 'fill');
    fill.style.width = `${Math.min(100, (view.steamStored ?? 0) / (view.steamStorage || 1) * 100)}%`; fill.style.background = '#d8dde2';
    bar.append(fill);
    g.append(el('span', '', `Steam stored: ${Math.floor(view.steamStored ?? 0)} / ${view.steamStorage} (${view.steamPerCraft} a craft)`), bar);
    gauges.replaceChildren(g);
    extra.textContent = view.made ? `Crafted here so far: ${view.made}` : '';
    message.textContent = view.message ?? '';
    render();
  };
  mv.custom({ slots: [null], recipe: null, output: null, progress: 0, steamStored: 0, steamStorage: ASSEMBLER.steamStorage,
    steamPerCraft: ASSEMBLER.steamPerCraft, made: 0, status: '' });
}

// The workbench's selection box in the world, for the outline (main.js):
// only on the Capture tab.
export function benchBox(view, at, tab = 'capture') {
  if (!view?.size || !at || tab !== 'capture') return null;
  const [ox, oy, oz] = view.offset, [sx, sy, sz] = view.size;
  return { x0: at.x + ox, y0: at.y + oy, z0: at.z + oz, x1: at.x + ox + sx - 1, y1: at.y + oy + sy - 1, z1: at.z + oz + sz - 1 };
}

export function buildBlueprintBench(mv) {
  head(mv, BLOCK.BLUEPRINT_BENCH, 'Blueprint Workbench');
  const tabs = el('div', 'drawbridge-row');
  const saveTab = el('div', 'blueprint-tab'), libraryTab = el('div', 'blueprint-tab'), buildTab = el('div', 'blueprint-tab');
  const editorTab = el('div', 'blueprint-tab');
  const panels = { capture: ['Capture', saveTab], library: ['Library', libraryTab], build: ['Build', buildTab], editor: ['Editor', editorTab] };
  const tabButtons = {};
  const showTab = (name) => {
    mv.benchTab = mv.lastBenchTab = name;
    for (const [key, [, panel]] of Object.entries(panels)) { tabButtons[key].classList.toggle('selected', key === name); panel.hidden = key !== name; }
  };
  for (const [key, [label]] of Object.entries(panels)) tabButtons[key] = button(label, () => showTab(key), 'drawbridge-dir');
  tabs.append(...Object.values(tabButtons));
  mv.root.append(tabs, saveTab, libraryTab, buildTab, editorTab);
  showTab(mv.lastBenchTab ?? 'capture');

  // ---- Capture ----
  saveTab.append(el('p', 'machine-about', 'Saves the blocks inside the blue box as a Blueprint item. The box is placed from this workbench: '
    + `move it with Offset and size it (up to ${BLUEPRINT.maxSize} on each side).`));
  const send = (offset, size) => mv.sendAction('box', { offset, size });
  const axisRow = (label, key, tip) => {
    const row = el('div', 'drawbridge-row'), values = [];
    row.title = tip;
    row.append(el('span', 'blueprint-label', label));
    ['X', 'Y', 'Z'].forEach((axis, i) => {
      const value = el('span', 'drawbridge-length', '');
      const change = (d) => {
        const v = mv.view; if (!v) return;
        const next = [...v[key]]; next[i] += d;
        if (key === 'size') next[i] = Math.max(1, Math.min(BLUEPRINT.maxSize, next[i]));
        send(key === 'offset' ? next : v.offset, key === 'size' ? next : v.size);
      };
      row.append(el('span', '', axis), button('−', () => change(-1)), value, button('+', () => change(1)));
      values.push(value);
    });
    return { row, values };
  };
  const offset = axisRow('Offset', 'offset', 'Where the box\'s lowest corner is, counted from this workbench (X east, Y up, Z south).');
  const size = axisRow('Size', 'size', 'How many blocks the box spans along each axis.');
  const nameInput = el('input', 'blueprint-name'); nameInput.maxLength = BLUEPRINT.maxName; nameInput.placeholder = 'Name';
  const tipInput = el('textarea', 'blueprint-tip'); tipInput.maxLength = BLUEPRINT.maxTip; tipInput.rows = 2;
  tipInput.placeholder = 'Tooltip (optional): what it is for, which monkeys to give it…';
  for (const [input, action] of [[nameInput, 'name'], [tipInput, 'tip']]) {
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && input === nameInput) input.blur(); });
    input.addEventListener('change', () => mv.sendAction(action, input.value));
  }
  const clearLabel = el('label', 'blueprint-clear'), clear = el('input');
  clear.type = 'checkbox';
  clear.addEventListener('change', () => mv.sendAction('clear', clear.checked));
  clearLabel.title = 'A Builder with a hammer breaks anything inside the box that isn\'t part of the design (empty space stays empty).';
  clearLabel.append(clear, el('span', '', ' Clear empty space'));
  const saveButton = button(`Save · ${costText(BLUEPRINT_SAVE_COST)}`, () => mv.sendAction('save'), 'drawbridge-go');
  const libraryButton = button('Save to Library', () => mv.sendAction('library'), 'drawbridge-go',
    'Creative: write this selection, name and tooltip into the built-in library (server/blueprintLibrary.json)');
  const message = el('p', 'quest-message', '');
  const actions = el('div', 'drawbridge-row'); actions.append(saveButton, libraryButton);
  saveTab.append(offset.row, size.row, nameInput, tipInput, clearLabel, actions, message);

  // ---- Build ----
  buildTab.append(el('p', 'machine-about', 'Put a Blueprint here and place it: Builder monkeys that target this workbench build it, '
    + `each with materials from its own supply chest. The build must start within ${BLUEPRINT.jobRange} blocks of the workbench.`));
  const slotRow = el('div', 'drawbridge-row blueprint-build-slot');
  const slot = mv.slot(0, 'Blueprint', ITEM.BLUEPRINT, 'The Blueprint to build (only Blueprints go here)');
  const bpInfo = el('div', 'blueprint-info');
  slotRow.append(slot, bpInfo);
  const sendJob = (change) => {
    const job = mv.view?.job;
    if (!job) return;
    const next = { x: job.x, y: job.y, z: job.z, rot: job.rot, mirror: job.mirror };
    change(next);
    mv.sendAction('job', next);
  };
  const placeRow = el('div', 'drawbridge-row');
  const placeButton = button('Place', () => mv.pickJob?.(), 'drawbridge-go', 'Click the block the blueprint\'s lowest corner should stand on (walk there first if it\'s far)');
  const turnButtons = [button('⟲', () => sendJob((j) => { j.rot = (j.rot + 3) % 4; }), 'drawbridge-dir', 'Turn a quarter turn left'),
    button('⟳', () => sendJob((j) => { j.rot = (j.rot + 1) % 4; }), 'drawbridge-dir', 'Turn a quarter turn right'),
    button('Mirror', () => sendJob((j) => { j.mirror = !j.mirror; }), 'drawbridge-dir', 'Flip it east to west')];
  placeRow.append(placeButton, ...turnButtons);
  const nudgeRow = el('div', 'drawbridge-row');
  nudgeRow.title = 'Nudge the placement one block';
  const nudges = [['W', -1, 0, 0], ['E', 1, 0, 0], ['N', 0, 0, -1], ['S', 0, 0, 1], ['Down', 0, -1, 0], ['Up', 0, 1, 0]]
    .map(([label, dx, dy, dz]) => button(label, () => sendJob((j) => { j.x += dx; j.y += dy; j.z += dz; }), 'drawbridge-dir'));
  nudgeRow.append(el('span', 'blueprint-label', 'Nudge'), ...nudges);
  // Repeats: copies side by side along the blueprint's own axes (they turn
  // with it), each axis a count and a gap.
  const repeatValues = [];
  const sendRepeat = (axis, field, d) => {
    const r = mv.view?.job?.repeat ?? { count: [1, 1, 1], gap: [0, 0, 0] };
    const next = { count: [...r.count], gap: [...r.gap] };
    const max = field === 'count' ? BLUEPRINT.maxRepeat : BLUEPRINT.maxGap, min = field === 'count' ? 1 : 0;
    next[field][axis] = Math.max(min, Math.min(max, next[field][axis] + d));
    mv.sendAction('repeat', next);
  };
  const repeatRows = ['Width', 'Height', 'Depth'].map((label, axis) => {
    const row = el('div', 'drawbridge-row blueprint-repeat');
    row.title = `Copies side by side along the blueprint's ${label.toLowerCase()} (they turn with it), and the gap between them`;
    const count = el('span', 'drawbridge-length', '1'), gap = el('span', 'drawbridge-length', '0');
    row.append(el('span', 'blueprint-label', label), el('span', '', '×'), button('−', () => sendRepeat(axis, 'count', -1)), count,
      button('+', () => sendRepeat(axis, 'count', 1)), el('span', '', 'gap'), button('−', () => sendRepeat(axis, 'gap', -1)), gap,
      button('+', () => sendRepeat(axis, 'gap', 1)));
    repeatValues.push({ count, gap, buttons: [...row.querySelectorAll('button')] });
    return row;
  });
  const confirmRow = el('div', 'drawbridge-row');
  const confirmButton = button('Confirm and build', () => mv.sendAction('confirm', !mv.view?.job?.confirmed), 'drawbridge-go',
    'Ghost blocks show the plan while this screen (or one of its Builders\' screens) is open: blue to build, red blocked, green built.');
  const cancelButton = button('Remove job', () => mv.sendAction('cancel'), 'drawbridge-dir', 'Forget the placement (nothing built is undone)');
  confirmRow.append(confirmButton, cancelButton);
  const jobText = el('p', 'machine-note', ''), buildMessage = el('p', 'quest-message', '');
  buildTab.append(slotRow, placeRow, nudgeRow, el('div', 'blueprint-label', 'Repeat'), ...repeatRows, confirmRow, jobText, buildMessage);

  // ---- Editor ----
  editorTab.append(el('p', 'machine-about', 'Opens a full-screen editor on a copy of the Blueprint in the Build tab\'s slot, or on a blank one. '
    + 'Rearrange its blocks freely; new kinds of block must be ones you hold. Saving makes a new Blueprint item and costs '
    + `${costText(BLUEPRINT_SAVE_COST)}.`));
  const editRow = el('div', 'drawbridge-row');
  const editButton = button('Edit this Blueprint', () => mv.view?.blueprint && mv.openEditor?.(mv.view.blueprint), 'drawbridge-dir');
  editRow.append(editButton, button('New blank Blueprint', () => mv.openEditor?.(null), 'drawbridge-dir'));
  const editInfo = el('p', 'machine-note', '');
  editorTab.append(editRow, editInfo);

  // ---- Library ----
  libraryTab.append(el('p', 'machine-about', 'Ready-made blueprints. Hover one to see what it is for.'));
  const library = el('ul', 'machine-recipes blueprint-library');
  library.style.maxHeight = '18em';
  libraryTab.append(library);
  let libraryKey = '';

  mv.custom = (view) => {
    mv.view = view;
    mv.benchView = view;
    setStatus(mv, '');
    view.offset.forEach((v, i) => { offset.values[i].textContent = `${v}`; });
    view.size.forEach((v, i) => { size.values[i].textContent = `${v}`; });
    if (document.activeElement !== nameInput) nameInput.value = view.name ?? '';
    if (document.activeElement !== tipInput) tipInput.value = view.tip ?? '';
    clear.checked = !!view.clear;
    libraryButton.hidden = !mv.isCreative?.();
    message.textContent = mv.benchTab === 'capture' ? view.message ?? '' : '';
    buildMessage.textContent = mv.benchTab === 'build' ? view.message ?? '' : '';
    if (view.message) mv.editorMessage?.(view.message);
    editButton.disabled = !view.blueprint;
    editInfo.textContent = view.blueprint ? `In the slot: ${view.blueprint.name} (${view.blueprint.size.join('×')})` : 'No Blueprint in the slot.';
    // Build tab.
    if (mv.cells[0]) {
      renderStack(mv.cells[0], view.slots?.[0] ?? null);
      if (!view.slots?.[0]) { const ghost = itemIcon(ITEM.BLUEPRINT); ghost.classList.add('ghost'); mv.cells[0].append(ghost); }
    }
    const bp = view.blueprint, job = view.job, repeat = job?.repeat ?? { count: [1, 1, 1], gap: [0, 0, 0] };
    const copies = repeat.count[0] * repeat.count[1] * repeat.count[2];
    if (bp) rememberTop(bp.id, bp.size, bp.blocks);
    bpInfo.replaceChildren(...(bp ? [topImage(bp.id), el('strong', '', bp.name),
      el('span', 'machine-note', ` ${turnedSize(repeatSize(bp, job?.repeat), job?.rot ?? 0).join('×')}${copies > 1 ? ` · ${copies} copies` : ''}`),
      el('div', 'machine-note', `${copies > 1 ? 'Takes' : 'Each copy takes'}: ${bp.materials.map(({ item, count }) => `${count * copies} ${name(item)}`).join(', ') || 'nothing'}`)]
      : [el('span', 'machine-note', 'No Blueprint')]));
    repeatValues.forEach(({ count, gap, buttons }, axis) => {
      count.textContent = `${repeat.count[axis]}`; gap.textContent = `${repeat.gap[axis]}`;
      for (const b of buttons) b.disabled = !job;
    });
    if (bp) bpInfo.title = bp.tip || bp.name;
    placeButton.textContent = job ? 'Move' : 'Place';
    placeButton.disabled = !bp;
    for (const b of [...turnButtons, ...nudges, confirmButton, cancelButton]) b.disabled = !job;
    confirmButton.textContent = job?.confirmed ? 'Building ✓ (click to pause)' : 'Confirm and build';
    jobText.textContent = !bp ? 'Put a Blueprint in the slot.' : !job ? 'Not placed yet.'
      : `Corner at ${job.x}, ${job.y}, ${job.z}${job.rot ? `, turned ${job.rot * 90}°` : ''}${job.mirror ? ', mirrored' : ''}.`
        + (job.confirmed ? ' Builders that target this workbench are building it.' : ' Confirm it to start building.');
    if (bp?.clear) jobText.textContent += ' Clear empty space is on: Builders with a hammer clear the box.';
    const key = JSON.stringify(view.library ?? []);
    if (key !== libraryKey) {
      libraryKey = key;
      library.replaceChildren(...(view.library ?? []).map((bp) => {
        const li = el('li', 'machine-recipe blueprint-entry');
        li.title = bp.tip || bp.name;
        const info = el('div', 'blueprint-info');
        info.append(el('strong', '', bp.name), el('span', 'machine-note', ` ${bp.size.join('×')}`),
          el('div', 'machine-note', bp.tip ?? ''),
          el('div', 'machine-note', `Builds with: ${bp.materials.map(({ item, count }) => `${count} ${name(item)}`).join(', ')}`));
        li.append(topImage(`premade:${bp.key}`), info, chips(bp.cost), button('Make', () => mv.sendAction('craft', bp.key), 'drawbridge-go', `Costs ${costText(bp.cost)}`));
        return li;
      }));
      if (!library.children.length) library.append(el('li', 'machine-note', 'The library is empty.'));
    }
  };
  mv.custom({ slots: [null], offset: [...BLUEPRINT.defaultOffset], size: [...BLUEPRINT.defaultSize], name: '', tip: '', clear: false,
    library: [], job: null, blueprint: null });
}
