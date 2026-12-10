// Inventory screen, in crafting and container modes. All show the 27-slot main grid and the
// hotbar row. Clicks go to the server, which moves the stacks and answers with
// the new inventory (and container); nothing changes locally until then.
// Shift-click moves a stack across: between a container and the inventory,
// or with no container, between the hotbar and the main grid.
//   inventory (E):  a slowly turning preview of your player model, and the
//                   discovered recipes that need no station
//   workbench:      the same, plus workbench recipes
//   furnace, chest, anvil: containers, updated live by the server for everyone
//                   who has them open. Furnace: input, fuel and output slots
//                   with a fuel flame and smelting arrow. Chest: 27 slots above
//                   the inventory. Anvil: one slot for a moddable item, its
//                   modifiers, and a Reroll button.

import * as THREE from 'three';
import { HOTBAR_SIZE, INVENTORY_SIZE, FLUID } from '/shared/config.js';

const CHEST_SIZE = 27;
export const CONTAINERS = ['furnace', 'alloyFurnace', 'tank', 'boiler', 'crusher', 'chest', 'anvil', 'depot', 'drawbridge', 'assembler', 'blueprintBench'];
import { C2S } from '/shared/protocol.js';
import { getItemDef } from '/shared/items.js';
import { recipesAt, browserRecipes, filterRecipesByOutput, canAfford, countItems, ANVIL_REROLL_COST } from '/shared/recipes.js';
import { canHaveMods, modLines, stackName } from '/shared/modifiers.js';
import { renderStack, itemIcon } from './itemIcon.js';
import { isRod, BAIT, BAIT_ITEMS } from '/shared/fishing.js';
import { createPlayerModel, animatePlayer } from './render/models.js';
import { MachineView, MACHINE_KINDS } from './machinePanels.js';

const PREVIEW_TURN_SPEED = 0.6;

export class InventoryScreen {
  constructor(conn) {
    this.conn = conn;
    this.cursorEl = document.getElementById('inv-cursor');
    this.recipeList = document.getElementById('inv-recipes');
    this.recipeSearch = document.getElementById('inv-recipe-search');
    this.recipeSearch.addEventListener('input', () => this.renderRecipes());
    this.obtained = new Set();
    this.open = false;
    this.creative = false;
    this.creativeState = { immortal: false, flightAllowed: false, invisible: false, breakAny: false, infiniteItems: false, frozenTime: false, speed: 1 };
    this.creativeControls = document.getElementById('inv-creative-controls');
    for (const button of this.creativeControls.querySelectorAll('[data-creative-action]')) {
      button.addEventListener('click', () => this.conn.send({ type: C2S.CREATIVE_ACTION,
        action: button.dataset.creativeAction }));
    }
    this.speedInput = document.getElementById('creative-speed');
    this.speedInput.addEventListener('change', () => this.conn.send({ type: C2S.CREATIVE_ACTION,
      action: 'setSpeed', value: Number(this.speedInput.value) }));
    this.mode = 'inventory';
    // Block position of the workbench or furnace in use, or null.
    this.at = null;
    this.inventory = { slots: new Array(INVENTORY_SIZE).fill(null), cursor: null, armor: null, accessory: null };
    this.armorEl = document.getElementById('inv-armor');
    this.armorEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      this.conn.send({ type: C2S.INVENTORY_CLICK, armor: true, slot: 0, button: e.button === 2 ? 'right' : 'left', shift: e.shiftKey });
    });
    this.accessoryEl = document.getElementById('inv-accessory');
    this.accessoryEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      this.conn.send({ type: C2S.INVENTORY_CLICK, accessory: true, slot: 0,
        button: e.button === 2 ? 'right' : 'left', shift: e.shiftKey });
    });

    // Slot elements by inventory index: hotbar row is 0-8, main grid 9-35.
    this.slotEls = [];
    const main = document.getElementById('inv-main');
    const hotbar = document.getElementById('inv-hotbar');
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      this.onClick(slot, i, false);
      this.slotEls.push(slot);
    }
    main.append(...this.slotEls.slice(HOTBAR_SIZE));
    hotbar.append(...this.slotEls.slice(0, HOTBAR_SIZE));

    // Furnaces, steam machines, tanks and the depot share one layout.
    this.machineEl = document.getElementById('inv-machine');
    this.machine = new MachineView(this.machineEl, (slot, button, shift) => this.conn.send({
      type: C2S.INVENTORY_CLICK, slot, button, shift, container: true }),
      (action, value) => this.conn.send({ type: C2S.MACHINE_ACTION, action, value }));
    this.machine.isCreative = () => this.creative;
    this.chestSlots = [];
    const chest = document.getElementById('inv-chest');
    for (let i = 0; i < CHEST_SIZE; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      this.onClick(slot, i, true);
      chest.append(slot);
      this.chestSlots.push(slot);
    }
    this.anvilSlot = document.querySelector('[data-anvil]');
    this.onClick(this.anvilSlot, 0, true);
    this.anvilMods = document.getElementById('anvil-mods');
    this.rerollButton = document.getElementById('anvil-reroll');
    this.rerollButton.addEventListener('click', () => {
      if (this.mode === 'anvil' && this.at) this.conn.send({ type: C2S.ANVIL_REROLL, ...this.at });
    });
    this.anvilStack = null;

    document.getElementById('inventory').addEventListener('contextmenu', (e) => e.preventDefault());
    // Clicking outside the panel with a stack on the cursor throws it, like
    // Minecraft: left click the whole stack, right click one.
    document.getElementById('inventory').addEventListener('mousedown', (e) => {
      if (!this.open || !this.inventory.cursor || e.target.closest('.panel, button, input, select')) return;
      e.preventDefault();
      this.conn.send({ type: C2S.INVENTORY_CLICK, outside: true, slot: 0, button: e.button === 2 ? 'right' : 'left' });
    });
    document.addEventListener('mousemove', (e) => {
      this.cursorEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    });

    for (const [id, container] of [['sort-inventory', false], ['sort-chest', true]]) {
      document.getElementById(id).addEventListener('click', () => this.conn.send({ type: C2S.INVENTORY_SORT, container }));
    }

    this.preview = null;
  }

  // Sends clicks on a slot element: index into the inventory, or (container)
  // into the open container.
  onClick(el, index, container) {
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault();
      // Right click on one of your fishing rods (empty cursor): choose its bait.
      if (e.button === 2 && !container && !this.inventory.cursor && isRod(this.inventory.slots[index]?.item)) {
        this.openBait(el);
        return;
      }
      this.closeBait();
      this.conn.send({
        type: C2S.INVENTORY_CLICK, slot: index, button: e.button === 2 ? 'right' : 'left', shift: e.shiftKey, container,
      });
    });
  }

  // The Bait popup: each kind of bait, how many you have and what it does.
  // Picking one tells the server; the choice comes back with the inventory.
  openBait(anchor) {
    this.closeBait();
    const box = document.createElement('div');
    box.className = 'bait-popup';
    const title = document.createElement('div'); title.className = 'bait-title'; title.textContent = 'Bait';
    box.append(title);
    for (const item of BAIT_ITEMS) {
      const have = this.inventory.slots.reduce((n, s) => n + (s?.item === item && !s.mods?.length ? s.count : 0), 0);
      const row = document.createElement('button'); row.type = 'button';
      row.className = `bait-row${this.inventory.bait === item ? ' selected' : ''}${have ? '' : ' none'}`;
      const icon = itemIcon(item);
      const text = document.createElement('span');
      const name = document.createElement('b'); name.textContent = `${getItemDef(item).name} ×${have}`;
      const effect = document.createElement('small'); effect.textContent = BAIT[item].effect;
      text.append(name, document.createElement('br'), effect);
      row.append(icon, text);
      row.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); this.conn.send({ type: C2S.FISHING_BAIT, item }); this.closeBait(); });
      box.append(row);
    }
    const rect = anchor.getBoundingClientRect();
    box.style.left = `${Math.min(rect.right + 6, window.innerWidth - 240)}px`;
    box.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - 200))}px`;
    document.body.append(box);
    this.baitPopup = box;
    this.baitClose = (e) => { if (!box.contains(e.target)) this.closeBait(); };
    setTimeout(() => window.addEventListener('mousedown', this.baitClose), 0);
  }
  closeBait() {
    if (!this.baitPopup) return;
    this.baitPopup.remove(); this.baitPopup = null;
    window.removeEventListener('mousedown', this.baitClose);
  }

  // Built on first open, once we know the player's color.
  createPreview(color) {
    const canvas = document.getElementById('inv-preview');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const light = new THREE.DirectionalLight(0xffffff, 1.8);
    light.position.set(0.5, 1, 0.8);
    scene.add(light);
    const camera = new THREE.PerspectiveCamera(35, canvas.clientWidth / canvas.clientHeight, 0.1, 20);
    camera.position.set(0, 1.1, -4);
    camera.lookAt(0, 0.9, 0);
    const model = createPlayerModel({ color });
    scene.add(model);
    this.preview = { renderer, scene, camera, model };
  }

  // The caller shows and hides the #inventory screen element; these track state.
  // mode: 'inventory', 'workbench', 'furnace' or 'chest'; at: the block for the last three.
  show(color, mode = 'inventory', at = null) {
    this.open = true;
    this.mode = mode;
    this.at = at;
    const container = CONTAINERS.includes(mode);
    document.getElementById('inv-preview').hidden = container;
    document.getElementById('inv-armor-panel').hidden = container;
    document.getElementById('inv-accessory-panel').hidden = container;
    document.querySelector('.inv-crafting').hidden = container;
    this.machineEl.hidden = !MACHINE_KINDS.includes(mode);
    if (MACHINE_KINDS.includes(mode)) this.machine.build(mode);
    document.getElementById('inv-chest-panel').hidden = mode !== 'chest';
    document.getElementById('inv-anvil').hidden = mode !== 'anvil';
    document.getElementById('inv-crafting-title').textContent = this.creative ? 'Creative' : mode === 'workbench' ? 'Workbench' : 'Crafting';
    this.creativeControls.hidden = !this.creative || container;
    // Empty until the server's first CONTAINER message arrives.
    if (mode === 'chest') this.setContainer({ kind: 'chest', slots: new Array(CHEST_SIZE).fill(null) });
    if (mode === 'anvil') this.setContainer({ kind: 'anvil', slots: [null] });
    if (!container && !this.preview) this.createPreview(color);
    this.update(this.inventory);
  }

  setCreative(enabled) {
    this.creative = !!enabled;
    this.creativeControls.hidden = !this.creative || CONTAINERS.includes(this.mode);
    if (this.open) {
      document.getElementById('inv-crafting-title').textContent = this.creative ? 'Creative' : this.mode === 'workbench' ? 'Workbench' : 'Crafting';
      this.update(this.inventory);
    }
  }

  setCreativeState(state) {
    Object.assign(this.creativeState, state);
    document.getElementById('creative-immortal').textContent = `Immortality: ${this.creativeState.immortal ? 'On' : 'Off'}`;
    document.getElementById('creative-flight').textContent = `Allow flight: ${this.creativeState.flightAllowed ? 'On' : 'Off'}`;
    document.getElementById('creative-invisible').textContent = `Invisibility: ${this.creativeState.invisible ? 'On' : 'Off'}`;
    document.getElementById('creative-break-any').textContent = `Break any block: ${this.creativeState.breakAny ? 'On' : 'Off'}`;
    document.getElementById('creative-infinite').textContent = `Infinite items: ${this.creativeState.infiniteItems ? 'On' : 'Off'}`;
    document.getElementById('creative-freeze-time').textContent = `Freeze time: ${this.creativeState.frozenTime ? 'On' : 'Off'}`;
    this.speedInput.value = this.creativeState.speed;
    document.getElementById('creative-speed-value').textContent = `${this.creativeState.speed}×`;
  }

  setObtained(items) {
    this.obtained = new Set(items);
    if (this.open) this.renderRecipes();
  }

  addObtained(items) {
    for (const item of items) this.obtained.add(item);
    if (this.open) this.renderRecipes();
  }

  setSeed(seed) { this.machine.setSeed(seed); }

  // view: the server's CONTAINER message ({ kind, slots, ... }).
  setContainer(view) {
    if (MACHINE_KINDS.includes(view.kind)) { this.machine.setView(view); return; }
    if (view.kind === 'chest') {
      this.chestSlots.forEach((el, i) => renderStack(el, view.slots[i]));
      return;
    }
    if (view.kind === 'anvil') {
      this.anvilStack = view.slots[0];
      renderStack(this.anvilSlot, this.anvilStack);
      this.updateAnvil();
    }
  }

  // sendClose: tell the server (it puts the cursor stack back). Not needed when
  // the screen closes because we died; the server already emptied everything.
  hide(sendClose = true) {
    this.closeBait();
    if (!this.open) return;
    this.open = false;
    if (sendClose) this.conn.send({ type: C2S.INVENTORY_CLOSE });
  }

  // The anvil's modifier preview, and whether Reroll can be afforded.
  updateAnvil() {
    const stack = this.anvilStack;
    const lines = !stack ? ['Put in a weapon, tool, armor or accessory.']
      : !stack.mods?.length ? [`${getItemDef(stack.item).name}: no modifiers yet`]
        : [stackName(stack, getItemDef(stack.item).name), ...modLines(stack)];
    this.anvilMods.replaceChildren(...lines.map((text, i) => {
      const li = document.createElement('li');
      li.textContent = text;
      if (i === 0 && stack?.mods?.length) li.className = 'name';
      return li;
    }));
    const counts = countItems(this.inventory.slots);
    const affordable = ANVIL_REROLL_COST.every(({ item, count }) => (counts.get(item) ?? 0) >= count);
    this.rerollButton.disabled = !stack || !canHaveMods(stack.item) || !affordable;
  }

  // inventory: { slots, cursor } from the server.
  update(inventory) {
    this.inventory = inventory;
    this.slotEls.forEach((el, i) => renderStack(el, inventory.slots[i]));
    renderStack(this.cursorEl, inventory.cursor);
    renderStack(this.armorEl, inventory.armor);
    renderStack(this.accessoryEl, inventory.accessory);
    if (this.mode === 'anvil') this.updateAnvil();

    this.renderRecipes();
  }

  // Discovery comes from the team's history; affordability comes from this
  // player's current inventory. Creative keeps its complete catalogue.
  renderRecipes() {
    const station = this.mode === 'workbench' ? 'workbench' : null;
    const recipes = this.creative ? filterRecipesByOutput(recipesAt(station, true),this.recipeSearch.value)
      : browserRecipes(station, this.obtained, this.recipeSearch.value);
    const counts = countItems(this.inventory.slots);
    this.recipeList.replaceChildren(...recipes.map((recipe) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const affordable = canAfford(recipe, this.inventory.slots);
      button.disabled = !affordable;
      const out = document.createElement('div');
      out.className = 'slot';
      renderStack(out, { item: recipe.output, count: recipe.count });
      const text = document.createElement('div');
      text.className = 'recipe-text';
      const name = document.createElement('strong');
      name.textContent = getItemDef(recipe.output).name;
      const cost = document.createElement('span');
      cost.textContent = recipe.inputs.map(({ item, count }) => affordable
        ? `${count} ${getItemDef(item).name}`
        : `${getItemDef(item).name} ${counts.get(item) ?? 0} / ${count}`).join(' + ');
      text.append(name, cost);
      button.append(out, text);
      // Workbench recipes are checked against the workbench's position.
      button.addEventListener('click', (event) => this.conn.send({ type: C2S.CRAFT, recipe: recipe.id, at: this.at,
        shift: this.creative && event.shiftKey }));
      li.append(button);
      return li;
    }));
    if (!this.recipeList.children.length) {
      const li = document.createElement('li');
      li.className = 'hint';
      li.textContent = this.recipeSearch.value.trim() ? 'No matching recipes.'
        : this.creative ? 'No creative recipes.' : 'Find ingredients to discover recipes.';
      this.recipeList.append(li);
    }
  }

  // Per frame while open: turn the preview and show what's in hand.
  render(dt, held) {
    if (!this.open || !this.preview || CONTAINERS.includes(this.mode)) return;
    const { renderer, scene, camera, model } = this.preview;
    // The canvas scales with the window; keep the drawing buffer matching it.
    const canvas = renderer.domElement;
    if (canvas.width !== Math.floor(canvas.clientWidth * renderer.getPixelRatio())) {
      renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
      camera.aspect = canvas.clientWidth / canvas.clientHeight;
      camera.updateProjectionMatrix();
    }
    model.rotation.y += dt * PREVIEW_TURN_SPEED;
    animatePlayer(model, { dt, speed: 0, pitch: 0, held,
      armor: this.inventory.armor?.item ?? null, accessory: this.inventory.accessory?.item ?? null });
    renderer.render(scene, camera);
  }
}
