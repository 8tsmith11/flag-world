// Inventory and hotbar icons for block items: the item's own 3D model
// (models.js createItemModel, so textured blocks wear their tiles) drawn once
// from above at three-quarters by one small offscreen renderer, then kept as
// an image URL per item.
import * as THREE from 'three';
import { createItemModel, disposeModel } from './models.js';
import { BLOCK, blockBase, getBlockDef } from '/shared/blocks.js';
import { getItemDef } from '/shared/items.js';
import { isGate } from '/shared/signals.js';

// Blocks drawn from their model even though they have a drawn icon: shaped
// machines and stations, barrels, spikes, wire and pipe (joined on all six
// sides) and gates (with their names). Plain blocks always are.
const RENDERED = new Set([BLOCK.GLASS, BLOCK.ANVIL, BLOCK.WORKBENCH, BLOCK.BLUEPRINT_BENCH, BLOCK.STEAM_ASSEMBLER,
  BLOCK.FURNACE, BLOCK.ALLOY_FURNACE, BLOCK.CHEST, BLOCK.BRONZE_PIPE, BLOCK.FLUID_TANK, BLOCK.FLUID_PUMP,
  BLOCK.BOILER, BLOCK.CRUSHER, BLOCK.DRAWBRIDGE, BLOCK.EXPLOSIVE_BARREL, BLOCK.SPIKE_BARRICADE]);
export function rendersIcon(item) {
  const block = getItemDef(item).block;
  if (block === null || block === undefined) return false;
  return RENDERED.has(blockBase(block).base ?? block) || getBlockDef(block).signal === 'wire' || isGate(block);
}

const SIZE = 96;
const urls = new Map();
let renderer = null, scene = null, camera = null, failed = false;

function setup() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  // Top brightest, the left (+z) face a little darker, the right (+x) darker still.
  scene.add(new THREE.AmbientLight(0xffffff, 1.15));
  const light = new THREE.DirectionalLight(0xffffff, 1.9);
  light.position.set(0.35, 1, 0.75);
  scene.add(light);
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
}

// An image URL of the item's model, or null if WebGL isn't available.
export function itemIconURL(item) {
  if (urls.has(item)) return urls.get(item);
  if (failed) return null;
  try {
    if (!renderer) setup();
    const model = createItemModel(item, 1);
    scene.add(model);
    const box = new THREE.Box3().setFromObject(model), center = box.getCenter(new THREE.Vector3());
    const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    camera.left = camera.bottom = -radius * 0.92; camera.right = camera.top = radius * 0.92;
    camera.position.copy(center).add(new THREE.Vector3(1, 0.82, 1).normalize().multiplyScalar(radius * 4));
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL();
    scene.remove(model);
    disposeModel(model);
    urls.set(item, url);
    return url;
  } catch (error) {
    console.error('Item icon renderer:', error);
    failed = true;
    return null;
  }
}
