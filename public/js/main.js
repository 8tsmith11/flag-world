// Client entry: connects and says hello, shows the lobby or match-in-progress
// screen, then on WELCOME streams the local terrain from the server and
// runs fixed-rate input ticks and a per-frame render loop.

import { signalInfo, SIGNAL_USABLE } from '/shared/signals.js';
import { benchBox } from './automationPanels.js';
import { GhostBlocks, JobGhosts } from './render/ghostBlocks.js';
import {
  TICK_DT, TICK_RATE, PLAYER_EYE_HEIGHT, REACH_DISTANCE, RESPAWN_DELAY,
  BOW_COOLDOWN, DAY_LENGTH, HOTBAR_SIZE,
  VIEW_DISTANCE, VIEW_DISTANCE_MIN, VIEW_DISTANCE_MAX, LIGHTING, LOBBY_MEDIA, DRAGON_LORD, CHUNK_SIZE,
} from '/shared/config.js';
import { C2S, S2C, DEATH_CAUSE, FLAG_EVENT, TEAMS, ENTITY_TYPE } from '/shared/protocol.js';
import { WorldReceiver, ChunkStream } from './worldStreamClient.js';
import './hoverTips.js';
import {
  BLOCK, blocksAttack, canBreak, breakTicks, getBlockDef, isTargetable, isLava, isLiquid, isDoor, doorState, isMatureCrop, isFurnace, isChest, isAnvil, isFlowingWater, fluidKind, isWater,
} from '/shared/blocks.js';
import { breakingStats, rangedStats } from '/shared/tools.js';
import { getItemDef, ITEM, itemForBlock } from '/shared/items.js';
import { lookDirection, raycastBlock, raycastPlayers } from '/shared/raycast.js';
import { playerBoxOf, eyeHeight } from '/shared/physics.js';
import { Connection } from './net.js';
import { Input, SPRINT_KEY } from './input.js';
import { LocalPlayer } from './localPlayer.js';
import { DebugHud } from './debug.js';
import { TerrainTimings } from './render/terrainTimings.js';
import { Hotbar } from './hotbar.js';
import { LobbyScreen, MatchScreen, loadName } from './lobby.js';
import { HealthBar, EventFeed, ProgressBar, Toast, Label } from './hud.js';
import { FreeCamera } from './spectator.js';
import { InventoryScreen, CONTAINERS } from './inventoryScreen.js';
import { MonkeyScreen } from './monkeyScreen.js';
import { MerchantScreen } from './merchantScreen.js';
import { AncientScreen } from './ancientScreen.js';
import { AncientEffects } from './render/ancientEffects.js';
import { AncientMusic } from './ancientMusic.js';
import { ANCIENTS, inAncientArena } from '/shared/ancients.js';
import { QuestScreen } from './questScreen.js';
import { DepotRenderer } from './render/depotRenderer.js';
import { checkDepotSite, DOCK, DOCK_DIRS } from '/shared/merchant.js';
import { SPYGLASS, VIEW_DISTANCE_MAX as SPY_MAX, DRAWBRIDGE, FAR_TERRAIN, ATMOSPHERE } from '/shared/config.js';
import { drawbridgeCell } from '/shared/drawbridge.js';
import { createScene, setViewDistance } from './render/scene.js';
import { Clouds } from './render/clouds.js';
import { Sky } from './render/sky.js';
import { PostFx } from './render/postFx.js';
import { AmbientParticles } from './render/ambientParticles.js';
import { ATMOS, heightFogOn } from './render/atmosphere.js';
import { ChunkRenderer } from './render/chunkRenderer.js';
import { EntityRenderer } from './render/entityRenderer.js';
import { BlockHighlight } from './render/blockHighlight.js';
import { SelectionOutlines } from './render/selectionOutlines.js';
import { FlagRenderer } from './render/flagRenderer.js';
import { ViewModel } from './render/viewModel.js';
import { FurnaceEffects } from './render/furnaceEffects.js';
import { FluidRenderer } from './render/fluidRenderer.js';
import { configurableFluidFaces, chosenPipeFace, FLUID_FACES } from '/shared/fluidFaces.js';
import { placesThroughInteraction } from '/shared/interactions.js';
import { PortalRenderer } from './render/portalRenderer.js';
import { GrappleLine } from './render/grappleLine.js';
import { TurretRenderer } from './render/turretRenderer.js';
import { QuarryEffects } from './render/quarryEffects.js';
import { ExplosionEffects } from './render/explosionEffects.js';
import { DrawbridgeEffects } from './render/drawbridgeEffects.js';
import { FishingEffects } from './render/fishingEffects.js';
import { isRod } from '/shared/fishing.js';
import { setFishingBait } from './itemIcon.js';
import { LobbyMusic } from './lobbyMusic.js';
import { MatchFullscreen, enterFullscreen } from './fullscreen.js';
import { downloadLobbyView } from './render/capture.js';
import { Sounds } from './sounds.js';
import { AudioSettings } from './audioSettings.js';
import { AudioMixer } from './audioMixer.js';
import { Dialogue } from './dialogue.js';
import { StormEffects } from './render/stormEffects.js';
import { GraphicsSettings } from './graphicsSettings.js';
import { CoreEffects } from './render/coreEffects.js';
import { DragonLordRenderer } from './render/dragonLordRenderer.js';
import { ArenaEffects } from './render/arenaEffects.js';
import { BattleMusic } from './battleMusic.js';
import { inDragonArena, inFireSanctum } from '/shared/fireTempleArena.js';
import { MOB_SOUNDS } from '/shared/audio.js';
import { BlueprintEditor } from './blueprintEditor.js';
import { connectTops, receiveTop } from './blueprintTops.js';

// Cap on ticks simulated in one frame so a long stall doesn't burst-send inputs.
const MAX_TICKS_PER_FRAME = 5;
// Camera shake when you take damage: duration and starting offset in blocks.
const SHAKE_MS = 300;
const SHAKE_AMOUNT = 0.12;

// What the local player is doing in the match:
//   play      alive, sending inputs
//   dead      on the YOU DIED screen, waiting to respawn (or to start spectating)
//   spectate  eliminated, flying the free camera
//   ended     the match is over; the end screen stays up
const MODE = { PLAY: 'play', DEAD: 'dead', SPECTATE: 'spectate', ENDED: 'ended' };

const overlay = document.getElementById('overlay');
const status = document.getElementById('status');
const deathScreen = document.getElementById('death');
const deathCause = document.getElementById('death-cause');
const deathPrompt = document.getElementById('death-prompt');

// View distance, far-terrain (LOD) distance and resolution: client settings,
// remembered per browser, picked automatically on first launch.
let viewDistance = VIEW_DISTANCE;
const lodDistance = FAR_TERRAIN.distance;
const { renderer, scene, camera, ambient, sun } = createScene(viewDistance);
const graphics = new GraphicsSettings(renderer, (g) => {
  viewDistance = g.viewDistance;
  setViewDistance(scene, camera, viewDistance, sky?.fogScale ?? 1, lodDistance);
  if (chunks) { chunks.setViewDistance(viewDistance); chunks.lod.setQuality(g.lodCoarseDistance); }
  applyEffects(g.effects);
});
viewDistance = graphics.viewDistance;
setViewDistance(scene, camera, viewDistance, 1, lodDistance);
const sky = new Sky(scene, { ambient, sun });
// Visual effects by graphics preset (atmosphere, clouds, post effects, particles).
const postFx = new PostFx(renderer);
let particles = null;
function applyEffects(level) {
  ATMOS.atmosLevel.value = level;
  postFx.setLevel(level);
  clouds?.setLevel(level);
  particles?.setLevel(level);
}
// Underwater (Medium+): blue-green fog close in, caustics below the surface.
function updateUnderwater() {
  const eye = world && ATMOS.atmosLevel.value >= 1
    ? world.getBlock(Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z)) : 0;
  if (!isWater(eye)) { ATMOS.atmosUnderwater.value.x = 0; return false; }
  let top = Math.floor(camera.position.y);
  while (top < camera.position.y + 64 && isWater(world.getBlock(Math.floor(camera.position.x), top + 1, Math.floor(camera.position.z)))) top++;
  ATMOS.atmosUnderwater.value.set(1, top + 1);
  scene.fog.color.setHex(ATMOSPHERE.underwaterFog);
  scene.fog.near = ATMOSPHERE.underwaterNear; scene.fog.far = ATMOSPHERE.underwaterFar;
  sky.dome.material.uniforms.skyHorizon.value.copy(scene.fog.color);
  heightFogOn(false);
  return true;
}
// The match clock, for the time of day: the time of day and tick from
// WELCOME, and the latest server tick and when it arrived (performance.now()),
// so time runs on smoothly between messages.
let dayClock = null;
const input = new Input(renderer.domElement);
const debug = new DebugHud(document.getElementById('debug'));
const hotbar = new Hotbar(document.getElementById('hotbar'));
const health = new HealthBar(document.getElementById('health'));
const feed = new EventFeed(document.getElementById('feed'));
const grabBar = new ProgressBar(document.getElementById('grab'));
const toast = new Toast(document.getElementById('toast'));
const carryLabel = new Label(document.getElementById('carry'));
const entities = new EntityRenderer(scene);
const portals = new PortalRenderer(scene);
const bossRenderer = new DragonLordRenderer(scene);
const arenaEffects = new ArenaEffects(scene);
const turretRenderer = new TurretRenderer(scene);
// The local player's grappling hook rope (remote players' are on their models).
const grappleLine = new GrappleLine(scene);
const audioSettings = new AudioSettings();
const audioMixer = new AudioMixer(audioSettings);
const sounds = new Sounds(audioMixer);
const explosionEffects = new ExplosionEffects(scene, sounds);
const fishingEffects = new FishingEffects(scene, sounds);
const drawbridgeEffects = new DrawbridgeEffects(scene, sounds, (x, y, z) => quarryEffects?.steam(x, y, z));
entities.onGrenade = (id, position, fuse) => explosionEffects.grenade(id, position, fuse);
entities.onLitBarrel = (id, position) => explosionEffects.litBarrel(id, position);
const dialogue = new Dialogue(document.getElementById('subtitle'), audioSettings, audioMixer);
const music=new LobbyMusic(audioSettings);
const battleMusic = new BattleMusic(audioSettings);
const fullscreen=new MatchFullscreen(input);
fullscreen.onResume=()=>{if(lockable())input.requestLock();};
// Leaving fullscreen opens the pause menu.
fullscreen.onExit=()=>{if(lockable()&&!loading&&currentScreen===null)showScreen('overlay');};
document.addEventListener('pointerdown', () => sounds.unlock());
const flags = new FlagRenderer(scene, entities);
const highlight = new BlockHighlight(scene);
const selectionOutlines = new SelectionOutlines(scene);
const ghostBlocks = new GhostBlocks(scene);
const freeCamera = new FreeCamera();
// The access key from the shared link (online play) goes with the connection.
const accessKey = new URLSearchParams(location.search).get('key');
const conn = new Connection(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/${accessKey ? `?key=${encodeURIComponent(accessKey)}` : ''}`);
// The server streams the world (worldStreamClient.js): its metadata, light
// rays and far terrain arrive before the welcome; chunk columns on request.
const worldReceiver = new WorldReceiver(conn);
let stream = null;
// Loading ends once every column this close to the player is in and meshed.
const LOADING_RADIUS = 32;
const lobby = new LobbyScreen(conn);
let loading = null, loadingController = null;
const loadingBar = document.getElementById('world-loading-progress');
function updateLoading(percent) {
  if(!loading)return;
  loading.percent=Math.max(loading.percent,Math.min(100,percent));
  status.textContent='Generating world';loadingBar.value=loading.percent;
}
function beginLoading(percent=0) {
  loading ??= {percent:0};loadingBar.hidden=false;
  document.body.classList.add('loading-world');updateLoading(percent);showScreen('overlay');
}
function stopLoading() {
  loading=null;loadingBar.hidden=true;document.body.classList.remove('loading-world');
}
lobby.onStart=()=>beginLoading();
const matchScreen = new MatchScreen(conn);
const inventoryScreen = new InventoryScreen(conn);
const monkeyScreen = new MonkeyScreen(conn);
monkeyScreen.blockAt = (p) => world?.getBlock(p.x, p.y, p.z) ?? 0;
const merchantScreen = new MerchantScreen(conn);
const questScreen = new QuestScreen(conn);
const ancientScreen = new AncientScreen(conn);
const ancientEffects = new AncientEffects(scene);
const ancientMusic = new AncientMusic(audioSettings);
// A "!" over your Wise Monkey while his book has something new for you.
questScreen.onNews = on => entities.setWiseAlert(self?.team ?? null, on);
const depotRenderer = new DepotRenderer(scene);
// Outlines for the airship's dock while holding a Merchant Depot.
const depotPreview = new SelectionOutlines(scene);
const bridgePreview = new SelectionOutlines(scene);
const pickHint = document.getElementById('pick-hint');
for (const menu of [merchantScreen, questScreen, ancientScreen]) {
  menu.onOpen = () => { pickHint.hidden = true; closeInventory(false); if (monkeyScreen.open) monkeyScreen.close(false);
    showScreen(menu === merchantScreen ? 'merchant' : menu === ancientScreen ? 'ancient' : 'quests'); document.exitPointerLock(); input.release(); };
  menu.onClose = () => { pickHint.hidden = true; showScreen(null); };
}
ancientScreen.onClose = (relock) => { pickHint.hidden = true; showScreen(null); if (relock && lockable()) input.requestLock(); };
ancientScreen.onToast = (text) => toast.show(text);
// Picking a claimed Ancient's patrol/turret points works like a monkey's.
ancientScreen.onPick = prompt => { showScreen(null); pickHint.textContent = prompt; pickHint.hidden = false; input.requestLock(); };
ancientScreen.onPickChanged = prompt => { pickHint.textContent = prompt; };
merchantScreen.onToast = (text) => toast.show(text);
monkeyScreen.onOpen = () => { pickHint.hidden = true; closeInventory(false); showScreen('monkey'); document.exitPointerLock(); input.release(); };
monkeyScreen.onClose = relock => { pickHint.hidden = true; showScreen(null); if (relock && lockable()) input.requestLock(); };
// Selecting blocks for a monkey: a prompt over the crosshair, outlines on
// what's selected; E (or Esc) goes back to the panel.
monkeyScreen.onPick = prompt => { showScreen(null); pickHint.textContent = prompt; pickHint.hidden = false; input.requestLock(); };
monkeyScreen.onPickChanged = prompt => { pickHint.textContent = prompt; };
// Placing a Blueprint Workbench's build job (its Build tab's Place): the
// screen closes, left click picks the block the corner stands on (anywhere
// the player walks to), and the bench screen opens again if it's in reach.
// Esc goes back without placing.
const benchPicker = {
  picking: false, at: null, view: null, ghosts: new JobGhosts(),
  start(at, view) {
    this.picking = true; this.at = at; this.view = view;
    closeInventory(false); showScreen(null);
    pickHint.textContent = 'Placing the blueprint: left click the block its lowest corner stands on · Esc: back to the workbench';
    pickHint.hidden = false; input.requestLock();
  },
  // Where the corner would go with the crosshair on block p.
  placeAt(p) { const job = this.view?.job; return { x: p.x, y: p.y + 1, z: p.z, rot: job?.rot ?? 0, mirror: !!job?.mirror }; },
  choose(p) {
    conn.send({ type: C2S.MACHINE_ACTION, action: 'job', value: this.placeAt(p), at: this.at });
    this.finishPick();
  },
  unchoose() {},
  finishPick() {
    if (!this.picking) return;
    this.picking = false; pickHint.hidden = true;
    const at = this.at, s = player.state;
    if (Math.hypot(at.x + 0.5 - s.x, at.y + 0.5 - (s.y + eyeHeight(s)), at.z + 0.5 - s.z) <= REACH_DISTANCE
      && world.getBlock(at.x, at.y, at.z) === BLOCK.BLUEPRINT_BENCH) {
      openInventory('blueprintBench', at);
      conn.send({ type: C2S.OPEN_CONTAINER, ...at });
    }
  },
  // The plan where it would go now (the crosshair), else where it is.
  ghostCells() {
    const bp = this.view?.blueprint;
    const job = target ? this.placeAt(target) : this.view?.job;
    return bp && job ? this.ghosts.cells(world, bp, { ...job, repeat: this.view?.job?.repeat ?? null }, !!bp.clear, camera.position) : null;
  },
};
inventoryScreen.machine.pickJob = () => benchPicker.start(inventoryScreen.at, inventoryScreen.machine.benchView);
// The workbench's full-screen editor; it closes with the workbench screen.
const blueprintEditor = new BlueprintEditor(() => chunks.atlas);
inventoryScreen.machine.openEditor = (source) => blueprintEditor.show({
  source,
  held: () => inventoryScreen.inventory.slots.filter(Boolean).map((s) => s.item),
  infinite: () => inventoryScreen.creative && inventoryScreen.creativeState.infiniteItems,
  save: (data) => conn.send({ type: C2S.MACHINE_ACTION, action: 'edit', value: data }),
});
inventoryScreen.machine.editorMessage = (text) => blueprintEditor.message(text);
const benchGhosts = new JobGhosts();
monkeyScreen.onWorldGame = () => { closeInventory(false); showScreen(null); if (!input.locked) input.requestLock(); };
monkeyScreen.onCue = text => toast.show(text);
const creativeLabel = document.getElementById('creative-label');
function setCreative(enabled) {
  creativeLabel.hidden = !enabled;
  debug.setCreative(enabled);
  inventoryScreen.setCreative(enabled);
  if (player) {
    player.state.creative = enabled;
    if (!enabled) player.state.flying = player.state.flightAllowed = false;
  }
}
creativeLabel.addEventListener('click', (event) => {
  event.stopPropagation();
  if (!input.locked) conn.send({ type: C2S.CREATIVE_TOGGLE });
});

// No visible hint: double-click either title, then the four screen corners.
let titleClickAt = -Infinity;
let secretStep = -1;
let secretDeadline = 0;
for (const title of document.querySelectorAll('.secret-title')) {
  title.addEventListener('click', (event) => {
    event.stopPropagation();
    const now = performance.now();
    if (now - titleClickAt <= 400) {
      secretStep = 0;
      secretDeadline = now + 3000;
      titleClickAt = -Infinity;
    } else titleClickAt = now;
  });
}
document.addEventListener('click', (event) => {
  if (secretStep < 0 || event.target.closest('.secret-title')) return;
  if (event.target.closest('#creative-label')) { secretStep = -1; return; }
  event.preventDefault();
  event.stopPropagation();
  const quadrant = Number(event.clientX >= innerWidth / 2) + 2 * Number(event.clientY >= innerHeight / 2);
  if (performance.now() > secretDeadline || quadrant !== [0, 1, 3, 2][secretStep]) {
    secretStep = -1;
    return;
  }
  if (++secretStep === 4) {
    secretStep = -1;
    conn.send({ type: C2S.CREATIVE_TOGGLE });
  }
}, true);
// First-person arm, created on WELCOME in the player's color.
let viewModel = null;

let world = null;
let chunks = null;
let clouds = null;
let furnaceEffects = null;
let fluidRenderer = null;
let quarryEffects = null;
let stormEffects = null;
let coreEffects = null;
let player = null;
let seed = 0;
let connected = true;
let mode = MODE.PLAY;
// Latest server snapshot of the local player.
let self = null;
// Latest inventory from the server: { slots, cursor }.
let inventory = { slots: [], cursor: null };
// Block under the crosshair this frame, or null.
let target = null;
// Id of the player under the crosshair (in reach, in front of any block), or null.
let targetPlayer = null;
// Local mirror of the server's break progress, for display: { x, y, z, ticks } or null.
let breaking = null;
// Player id -> name, for the kill feed.
const names = new Map();
const playerTeams = new Map();
const flagTeams = new Map();
let shakeUntil = 0;
// Bow draw, mirrored from the server's rules for the arm, string and zoom:
// ticks drawn, and the local tick count before which a new draw doesn't build.
let drawTicks = 0;
let drawReadyAt = 0;
let localTick = 0;
const BOW_COOLDOWN_TICKS = Math.round(BOW_COOLDOWN * TICK_RATE);
// Crossbow loading, mirrored from the server's rules (Game.stepCrossbow) for
// the arm, bolt and zoom, and to know when a click fires.
let loadTicks = 0;
let crossbowLoaded = false;
let loadNeedsRelease = false;
// Base field of view, and how much a full draw zooms in.
const FOV = 75;
const DRAW_ZOOM = 10;
// Camera height above the feet, eased toward eyeHeight() as the player crouches.
let eyeOffset = PLAYER_EYE_HEIGHT;
const EYE_EASE = 14;
// On the death screen: when the click unlocks (performance.now() ms), whether
// it leads to spectating (eliminated) or a respawn, and whether we've asked.
let respawnAt = 0;
let eliminated = false;
let respawnRequested = false;

// One full-screen panel at a time: 'overlay' (connecting / click to play /
// disconnected), 'lobby', 'match', 'death', 'end', or null while playing with
// the mouse locked.
let currentScreen = 'overlay';
function showScreen(id) {
  currentScreen = id;
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('hidden', el.id !== id);
}

// Modes where the mouse drives the game; Esc brings up the click-to-continue overlay.
// Menus count as open only while their screen is the one showing: a menu
// flag left set behind another screen (a server update reopening a closed
// menu, a death) must never make "click to resume" ignore clicks.
function menuShowing() {
  return currentScreen === 'inventory' || currentScreen === 'monkey' || currentScreen === 'merchant' || currentScreen === 'quests'
    || currentScreen === 'ancient';
}
function lockable() {
  return player && connected && !menuShowing() && (mode === MODE.PLAY || mode === MODE.SPECTATE);
}
// Resuming closes any menu state left behind a screen that isn't showing.
function resume() {
  if (!lockable() || loading || fullscreen.paused) return;
  if (inventoryScreen.open) { inventoryScreen.hide(true); }
  if (monkeyScreen.open || monkeyScreen.worldGame) monkeyScreen.close(false);
  merchantScreen.close(); questScreen.close(); if (ancientScreen.open) ancientScreen.close(false);
  showScreen(null);
  // Back into fullscreen if it was left (this click is the gesture it needs).
  if (fullscreen.wanted) enterFullscreen().finally(() => { if (lockable()) input.requestLock(); });
  else input.requestLock();
}

overlay.addEventListener('click', resume);
// After a menu closes with Esc (which can't recapture the mouse), a click
// anywhere on the game resumes, not only on the canvas: HUD pieces can cover
// it. Buttons and labels that handle their own clicks are left alone.
document.addEventListener('click', (e) => {
  if (currentScreen !== null || input.locked) return;
  if (e.target.closest?.('button, a, input, select, label, #creative-label')) return;
  resume();
});
const resumeHint = document.getElementById('resume-hint');
const pipeModeHint = document.getElementById('pipe-mode-hint');
input.onLockChange = (locked) => {
  // Losing the mouse while selecting blocks (Esc) ends the selection.
  if (!locked && monkeyScreen.picking) { monkeyScreen.finishPick(); return; }
  if (!locked && benchPicker.picking) { benchPicker.finishPick(); return; }
  if (!locked && ancientScreen.picking) { ancientScreen.finishPick(); return; }
  if (lockable() && !loading) showScreen(locked ? null : 'overlay');
};

// E opens the inventory (freeing the mouse); E closes it and goes back to
// playing. Esc closes it too, back to the game rather than the pause overlay,
// but browsers don't let Esc recapture the mouse, so it waits for a click.
// Creative middle click picks the targeted block, like Minecraft: switch to it
// in the hotbar, else the server swaps it in from the inventory or hands out
// a stack, into an empty hotbar slot if there is one.
input.onMiddleClick = () => {
  if (!inventoryScreen.creative || !target || mode !== MODE.PLAY || monkeyScreen.picking || ancientScreen.picking || benchPicker.picking) return;
  const item = itemForBlock(target.id);
  if (item === null) return;
  const hotbarSlots = inventory.slots.slice(0, HOTBAR_SIZE);
  const have = hotbarSlots.findIndex((s) => s?.item === item);
  if (have >= 0) { input.slot = have; return; }
  const empty = hotbarSlots.findIndex((s) => !s);
  input.slot = empty >= 0 ? empty : input.slot;
  conn.send({ type: C2S.CREATIVE_ACTION, action: 'pickBlock', value: { item, slot: input.slot } });
};
input.onKey = (code) => {
  if (code === 'KeyE' && mode === MODE.PLAY && !monkeyScreen.picking && !ancientScreen.picking && !benchPicker.picking) openInventory('inventory', null);
};
window.addEventListener('keydown', e => {
  // With Keyboard Lock (localhost/HTTPS fullscreen) a quick Esc reaches the
  // page instead of releasing the mouse: release it here, which opens the menu.
  if (e.code === 'Escape' && input.locked && !e.repeat) document.exitPointerLock();
  // Selecting blocks for a monkey: E or Enter moves on to the next empty
  // field (or back to the panel); Esc goes straight back (in LAN fullscreen
  // it also leaves fullscreen).
  if ((e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Escape') && ancientScreen.picking && !e.repeat) { e.preventDefault(); ancientScreen.finishPick(); }
  else if ((e.code === 'KeyE' || e.code === 'Enter') && monkeyScreen.picking && !e.repeat) { e.preventDefault(); monkeyScreen.nextPick(); }
  else if (e.code === 'Escape' && monkeyScreen.picking && !e.repeat) { e.preventDefault(); monkeyScreen.finishPick(); }
  else if (e.code === 'Escape' && benchPicker.picking && !e.repeat) { e.preventDefault(); benchPicker.finishPick(); }
  else if (e.code === 'Escape' && monkeyScreen.worldGame) monkeyScreen.close(false);
});

// Graphics settings on the click-to-play overlay.
graphics.bindUI({ select: document.getElementById('graphics-preset'),
  viewInput: document.getElementById('view-distance'), viewValue: document.getElementById('view-distance-value'),
});
// Save now: on the pause screen during a match.
const saveNow = document.getElementById('save-now');
saveNow.addEventListener('click', (e) => { e.stopPropagation(); conn.send({ type: C2S.SAVE_GAME }); });
// Using the settings shouldn't count as a click to play.
document.getElementById('settings').addEventListener('click', (e) => e.stopPropagation());
window.addEventListener('keydown', (e) => {
  // Still locked means this is the same E press that just opened it.
  if (!inventoryScreen.open || e.repeat || input.locked) return;
  if (e.code === 'KeyE' && e.target !== inventoryScreen.recipeSearch) closeInventory(true);
  else if (e.code === 'Escape') closeInventory(false);
});

// screen: 'inventory', 'workbench', 'furnace' or 'chest'; at: that block.
function openInventory(screen, at) {
  if (monkeyScreen.open || monkeyScreen.picking || monkeyScreen.worldGame) monkeyScreen.close(false);
  merchantScreen.close(); questScreen.close(); ancientScreen.close(false);
  // Visible first: the preview sizes itself from its canvas.
  showScreen('inventory');
  inventoryScreen.show(player.color, screen, at);
  document.exitPointerLock();
}

// What kind of screen right-clicking this block opens, or null.
function stationKind(id) {
  if (id === BLOCK.WORKBENCH) return 'workbench';
  if (isFurnace(id)) return id === BLOCK.ALLOY_FURNACE || (id >= BLOCK.ALLOY_FURNACE && id < BLOCK.ALLOY_FURNACE + 4) ? 'alloyFurnace' : 'furnace';
  if (isChest(id)) return 'chest';
  if (isAnvil(id)) return 'anvil';
  if (['tank','boiler','crusher'].includes(fluidKind(id))) return fluidKind(id);
  if (id === BLOCK.MERCHANT_DEPOT) return 'depot';
  if (id === BLOCK.DRAWBRIDGE) return 'drawbridge';
  if (id === BLOCK.STEAM_ASSEMBLER) return 'assembler';
  if (id === BLOCK.BLUEPRINT_BENCH) return 'blueprintBench';
  return null;
}

// A workbench, furnace or chest screen closes if its block is gone or out of reach.
function checkContainer() {
  const at = inventoryScreen.open && inventoryScreen.at;
  if (!at) return;
  const s = player.state;
  const far = Math.hypot(at.x + 0.5 - s.x, at.y + 0.5 - (s.y + eyeHeight(s)), at.z + 0.5 - s.z) > REACH_DISTANCE + 1;
  if (far || stationKind(world.getBlock(at.x, at.y, at.z)) !== inventoryScreen.mode) closeInventory(false);
}

// relock: capture the mouse again right away (only possible from a gesture
// like the E key); otherwise the game shows "click to resume".
function closeInventory(relock, tellServer = true) {
  blueprintEditor.close();
  if (!inventoryScreen.open) return;
  inventoryScreen.hide(tellServer);
  showScreen(null);
  if (relock) input.requestLock();
}

function setInventory(inv) {
  inventory = inv;
  setFishingBait(inv.bait ?? null);
  if (player) player.state.accessory = inv.accessory?.item ?? null;
  hotbar.setInventory(inv.slots);
  inventoryScreen.update(inv);
  monkeyScreen.setInventory(inv);
  merchantScreen.setInventory(inv);
}

// Item id in hand (the selected hotbar slot), or null.
function heldItem() {
  return inventory.slots[input.slot]?.item ?? null;
}

// { strength, speed } for breaking with what's in hand.
// The stack in hand (with its modifiers), or null.
function heldStack() {
  return inventory.slots[input.slot] ?? null;
}

function heldTool() {
  return breakingStats(heldStack());
}

deathScreen.addEventListener('click', () => {
  if (mode !== MODE.DEAD || respawnRequested || performance.now() < respawnAt || !connected) return;
  if (eliminated) {
    startSpectating();
  } else {
    respawnRequested = true;
    conn.send({ type: C2S.RESPAWN });
  }
  // The click is a user gesture, so we can grab the mouse again right away.
  input.requestLock();
});

function nameOf(id) {
  return names.get(id) ?? `Player ${id}`;
}

// The killer's name: a known entity, else the name the server sent (the
// Dragon Lord and traps aren't entities), else null.
function killerOf({ killerId, killerName }) {
  if (killerId !== null && killerId !== undefined && names.has(killerId)) return names.get(killerId);
  return killerName ?? (killerId !== null && killerId !== undefined ? nameOf(killerId) : null);
}

function deathText(msg) {
  const { id, cause } = msg;
  const victim = nameOf(id);
  const killer = killerOf(msg);
  if (cause === DEATH_CAUSE.VOID) return killer ? `${killer} knocked ${victim} into the void` : `${victim} fell into the void`;
  if (cause === DEATH_CAUSE.FALL && !killer) return `${victim} fell from a high place`;
  if (cause === DEATH_CAUSE.LAVA) return `${victim} fell into lava`;
  if (cause === DEATH_CAUSE.MAGMA) return `${victim} burned on magma`;
  if (cause === DEATH_CAUSE.EXPLOSION) return killer ? `${killer} blew up ${victim}` : `${victim} was blown up`;
  if (cause === DEATH_CAUSE.SPIKES) return `${victim} was impaled on spikes`;
  return killer ? `${killer} killed ${victim}` : `${victim} died`;
}

// msg: the DEATH message, or null when we learn it from a snapshot (reclaiming a dead player).
function enterDeath(msg, isEliminated) {
  // The server has already dropped everything, cursor stack included.
  closeInventory(false, false);
  monkeyScreen.close(false);
  merchantScreen.close(false); questScreen.close(false); ancientScreen.close(false);
  mode = MODE.DEAD;
  drawTicks = 0;
  stepCrossbow(false, false, false);
  eliminated = isEliminated;
  respawnRequested = false;
  respawnAt = performance.now() + RESPAWN_DELAY * 1000;
  breaking = null;
  let cause = '';
  const killer = msg && killerOf(msg);
  if (msg?.cause === DEATH_CAUSE.VOID) cause = killer ? `${killer} knocked you into the void` : 'You fell into the void';
  else if (msg?.cause === DEATH_CAUSE.FALL && !killer) cause = 'You fell from a high place';
  else if (msg?.cause === DEATH_CAUSE.LAVA) cause = 'You fell into lava';
  else if (msg?.cause === DEATH_CAUSE.MAGMA) cause = 'You burned on magma';
  else if (msg?.cause === DEATH_CAUSE.EXPLOSION) cause = killer ? `Blown up by ${killer}` : 'You were blown up';
  else if (msg?.cause === DEATH_CAUSE.SPIKES) cause = 'You were impaled on spikes';
  else if (msg) cause = killer ? `Killed by ${killer}` : 'You died';
  deathCause.textContent = eliminated ? `${cause}${cause ? '. ' : ''}You have no flag, so you are eliminated.` : cause;
  document.body.classList.add('dead');
  document.exitPointerLock();
  showScreen('death');
}

function leaveDeath(snapshot) {
  mode = MODE.PLAY;
  document.body.classList.remove('dead');
  deathScreen.classList.remove('ready');
  // Drop anything pressed on the death screen and restart the tick clock.
  input.release();
  accumulator = 0;
  player.teleport(snapshot);
  showScreen(input.locked ? null : 'overlay');
}

function startSpectating() {
  mode = MODE.SPECTATE;
  document.body.classList.remove('dead');
  document.body.classList.add('spectating');
  const { x, y, z } = player.state;
  freeCamera.start(x, y + PLAYER_EYE_HEIGHT, z);
  status.textContent = 'Click to spectate';
  showScreen(input.locked ? null : 'overlay');
}

function endMatch(winnerId, winnerTeam, members = []) {
  closeInventory(false);
  monkeyScreen.close(false);
  merchantScreen.close(false); questScreen.close(false); ancientScreen.close(false); ancientEffects.clear();
  mode = MODE.ENDED;
  fullscreen.stop();
  document.body.classList.remove('dead');
  document.getElementById('end-title').textContent = `${TEAMS[winnerTeam]?.name ?? 'Team'} wins!`;
  document.getElementById('end-sub').textContent = members.join(', ');
  document.exitPointerLock();
  showScreen('end');
}

conn.onOpen(() => conn.send({ type: C2S.HELLO, name: loadName() }));

conn.on(S2C.LOBBY, (msg) => {
  stopLoading();
  fullscreen.stop();music.start();document.body.classList.remove('in-game');
  lobby.update(msg);
  showScreen('lobby');
});

conn.on(S2C.MATCH_IN_PROGRESS, (msg) => {
  matchScreen.update(msg);
  showScreen('match');
});

conn.on(S2C.ERROR, (msg) => {
  stopLoading();
  status.textContent = msg.message;
  lobby.showError(msg.message);
  matchScreen.showError(msg.message);
});

conn.on(S2C.GENERATION, (msg) => {
  beginLoading(msg.percent*LOBBY_MEDIA.serverProgressWeight);
});

// The world's metadata was sent just before this; chunks stream in after.
// Network snapshots wait until the world and player exist, then replay in order.
conn.on(S2C.WELCOME, async (msg) => {
  conn.pause();
  beginLoading(100*LOBBY_MEDIA.serverProgressWeight);
  loadingController = new AbortController();
  try {
    const received = await worldReceiver.world();
    if (!connected) return;
    startGame(msg, received);
    conn.resume();
  } catch (error) {
    if (!connected) return;
    stopLoading();
    status.textContent = `Could not load world (seed ${msg.seed}): ${error.message} Refresh to retry.`;
  } finally {
    loadingController = null;
  }
});

function startGame(msg, generated) {
  mode = MODE.PLAY;
  accumulator = 0;
  lastTime = performance.now();
  input.release();
  input.yaw = msg.players.find(p => p.id === msg.id)?.yaw ?? 0;
  input.pitch = msg.players.find(p => p.id === msg.id)?.pitch ?? 0;
  seed = msg.seed;
  dayClock = { baseTime: msg.dayTime, baseTick: msg.tick, tick: msg.tick, at: performance.now(), frozen: !!msg.dayFrozen };
  inventoryScreen.setCreativeState({ frozenTime: !!msg.dayFrozen });
  world = generated;
  for (const { key, team } of msg.doorTeams ?? []) world.doorTeams.set(key, team);
  turretRenderer.sync(msg.turrets);
  if (chunks && !chunks.disposed) chunks.dispose();
  chunks = new ChunkRenderer(scene, world, viewDistance, renderer);
  chunks.setLodDistance(lodDistance);
  chunks.lod.setQuality(graphics.lodCoarseDistance);
  stream = new ChunkStream(world, conn);
  stream.onColumn = (cx, cz, installed) => chunks.columnArrived(cx, cz, installed);
  stream.onDrop = (cx, cz) => chunks.columnDropped(cx, cz);
  worldReceiver.onLod = (columns) => {
    for (const { cx, cz } of columns) stream.noteColumn(cx, cz);
    chunks.lod.setColumns(columns);
  };
  clouds = new Clouds(scene, world);
  sky.setWorld(world);
  particles?.dispose();
  particles = new AmbientParticles(scene, world);
  applyEffects(graphics.effects);
  furnaceEffects = new FurnaceEffects(scene, world);
  fluidRenderer?.dispose();fluidRenderer=new FluidRenderer(scene);
  fluidRenderer.sync(msg.fluidNodes??[]);
  for(const {x,y,z} of msg.litBoilers??[])fluidRenderer.setBoilerLit(x,y,z,true);
  quarryEffects = new QuarryEffects(scene, world);
  stormEffects?.dispose();
  stormEffects = world.stormCloud ? new StormEffects(scene, world.stormCloud, audioMixer) : null;
  coreEffects?.dispose();
  coreEffects = new CoreEffects(scene, world, audioMixer);
  explosionEffects.clear();
  for (const { x, y, z, id } of msg.quarryStones ?? []) quarryEffects.changed(x, y, z, id);
  for (const { x, y, z } of msg.litFurnaces ?? []) furnaceEffects.setLit(x, y, z, true);
  for (const portal of msg.portals ?? []) portals.add(portal);
  portals.setWorld(world);
  bossRenderer.setState(msg.boss);
  self = msg.players.find((p) => p.id === msg.id);
  audioSettings.setPlayer(self.name);
  player = new LocalPlayer(msg.id, msg.color, self, world);
  inventoryScreen.setObtained(msg.teamObtained ?? []);
  setCreative(!!msg.creative);
  inventoryScreen.setCreativeState({ immortal: !!msg.immortal, flightAllowed: !!msg.flightAllowed, infiniteItems: !!msg.infiniteItems,
    invisible: !!msg.invisible, breakAny: !!msg.breakAny, speed: msg.speed ?? 1 });
  for (const p of msg.players) {
    names.set(p.id, p.name);
    playerTeams.set(p.id, p.team);
    if (p.id !== msg.id) entities.add(p.id, p);
  }
  for (const f of msg.flags) { flags.add(f); flagTeams.set(f.id, f.team); }
  health.set(self.hp, self.maxHp);
  for (const e of msg.entities) {
    if (e.name) names.set(e.id, e.name);
    entities.add(e.id, e);
  }
  setInventory(msg.inventory);
  inventoryScreen.setSeed(msg.seed);
  depotRenderer.set(msg.merchants);
  questScreen.reset(); questScreen.receive(msg.quests);
  viewModel = new ViewModel(player.color);
  status.textContent = loading ? 'Loading terrain…' : 'Click to play';
  document.body.classList.add('in-game');
  fullscreen.start();
  showScreen('overlay');
  if (self.eliminated) startSpectating();
  else if (self.dead) enterDeath(null, false);
  if (msg.winnerId !== null) endMatch(msg.winnerId, msg.winnerTeam, msg.winnerMembers);
  if(loading)showScreen('overlay');
  // Replacing this callback is idempotent, so a reclaim cannot start a second
  // render loop against the same camera and canvas.
  renderer.setAnimationLoop(frame);
}

conn.on(S2C.DAMAGE, (msg) => {
  if (msg.id === player?.id) {
    shakeUntil = performance.now() + SHAKE_MS;
    health.set(msg.hp, self?.maxHp);
  } else {
    sounds.mobDamage(entities.entities.get(msg.id), msg.hp);
    entities.flash(msg.id);
  }
});


conn.on(S2C.DEATH, (msg) => {
  const colors = [msg.id, msg.killerId].filter((id) => id !== null).map((id) =>
    ({ name: nameOf(id), color: TEAMS[playerTeams.get(id)]?.color ?? 0xffffff }));
  if (msg.eliminated) feed.add(`☠ ${deathText(msg)} — ELIMINATED`, 'elim', colors);
  else feed.add(deathText(msg), '', colors);
  if (msg.id === player?.id && mode !== MODE.ENDED) enterDeath(msg, msg.eliminated);
});

// Grab, drop and return are silent in the feed; the owner gets a private notice.
conn.on(S2C.FLAG_EVENT, (msg) => {
  const mine = flagTeams.get(msg.flag) === self?.team;
  switch (msg.kind) {
    case FLAG_EVENT.TAKEN:
      if (mine) toast.show('Your flag has been taken!');
      break;
    case FLAG_EVENT.DROPPED:
      if (mine) toast.show('Your flag has been dropped!');
      break;
    case FLAG_EVENT.RETURNED:
      flags.puff(msg.flag);
      if (mine) toast.show('Your flag has returned.');
      break;
    case FLAG_EVENT.CAPTURED:
      feed.add(`${nameOf(msg.by)} captured ${TEAMS[flagTeams.get(msg.flag)]?.name}'s flag`, '',
        [{ name: nameOf(msg.by), color: TEAMS[playerTeams.get(msg.by)]?.color ?? 0xffffff },
          { name: TEAMS[flagTeams.get(msg.flag)]?.name, color: TEAMS[flagTeams.get(msg.flag)]?.color ?? 0xffffff }]);
      if (mine) toast.show('Your flag has been captured. You are flagless.');
      break;
  }
});

conn.on(S2C.MATCH_END, (msg) => endMatch(msg.winnerId, msg.winnerTeam, msg.members));

conn.on(S2C.ENTITY_SPAWN, (msg) => {
  if (msg.entity.name) names.set(msg.entity.id, msg.entity.name);
  entities.add(msg.entity.id, msg.entity);
});
conn.on(S2C.ENTITY_DESPAWN, (msg) => entities.remove(msg.id));
conn.on(S2C.PORTAL_SPAWN, (msg) => portals.add(msg.portal));
conn.on(S2C.PORTAL_DESPAWN, (msg) => portals.remove(msg.id));
conn.on(S2C.BOSS_STATE, msg => {
  const wasSleeping = bossRenderer.state?.status === 'sleeping';
  bossRenderer.setState(msg.boss);
  if (wasSleeping && msg.boss.status === 'active' && world
    && player && inDragonArena(world, player.state.x, player.state.z))
    audioMixer.play(MOB_SOUNDS.dragon.attack, DRAGON_LORD.roarGain, msg.boss, DRAGON_LORD.roarRange);
});
// World events such as the goblins breaching the surface.
conn.on(S2C.ANNOUNCE, msg => {
  feed.add(msg.text, 'win');
  toast.show(msg.text);
});
conn.on(S2C.BOSS_VICTORY, msg => {
  feed.add(`${msg.name} has slain the Dragon Lord.`, 'win');
  if (world && player && inDragonArena(world, player.state.x, player.state.z)) {
    battleMusic.playVictory();
    const arena = world.dragonArena;
    portals.burst(arena.x + 0.5, arena.y + 4, arena.z + 0.5);
  }
});
conn.on(S2C.EMBER_BURST, (msg) => portals.burst(msg.x, msg.y, msg.z));
conn.on(S2C.QUARRY_PUFF, (msg) => quarryEffects?.puff(msg.x, msg.y, msg.z));
conn.on(S2C.EXPLOSION, (msg) => { if (world) explosionEffects.explode(msg.x, msg.y, msg.z, msg.radius, msg.kind, camera.position); });
conn.on(S2C.DRAWBRIDGE_JOG, (msg) => { if (world) drawbridgeEffects.jog(msg.x, msg.y, msg.z, msg.dx ?? 0, msg.dz ?? -1); });
conn.on(S2C.DRAWBRIDGE_SLIDE, (msg) => { if (world && msg.from && msg.to) drawbridgeEffects.slide(msg.from, msg.to, msg.seconds, !!msg.laying); });
conn.on(S2C.STEAM_PUFF, (msg) => quarryEffects?.steam(msg.x,msg.y,msg.z));
conn.on(S2C.CREATIVE, (msg) => {
  setCreative(msg.enabled);
  inventoryScreen.setCreativeState(msg);
  if (player) {
    player.state.flying = !!msg.flying;
    player.state.flightAllowed = !!msg.flightAllowed;
    player.state.creativeSpeed = msg.speed ?? 1;
  }
});
conn.on(S2C.CAPTURE_LOBBY,()=>downloadLobbyView(renderer,scene,camera).catch(error=>toast.show(error.message)));
conn.on(S2C.DAY_TIME, (msg) => {
  dayClock = { baseTime: msg.dayTime, baseTick: msg.tick, tick: msg.tick, at: performance.now(), frozen: !!msg.frozen };
  inventoryScreen.setCreativeState({ frozenTime: !!msg.frozen });
});
conn.on(S2C.INVENTORY, (msg) => setInventory({ slots: msg.slots, cursor: msg.cursor,
  armor: msg.armor, accessory: msg.accessory }));
conn.on(S2C.TEAM_OBTAINED, (msg) => inventoryScreen.addObtained(msg.items));
conn.on(S2C.SWING, (msg) => entities.swing(msg.id));
// An NPC answered us (only us): subtitle and voice, and its jaw moves.
conn.on(S2C.SPEAK, (msg) => {
  const seconds = dialogue.say(msg, entities.object(msg.id)?.position ?? null);
  entities.talk(msg.id, msg.sound ? 0.8 : seconds);
});
conn.on(S2C.CONTAINER, (msg) => {
  const at = inventoryScreen.at;
  if (msg.kind === 'drawbridge') openBridge = { x: msg.x, y: msg.y, z: msg.z, dir: msg.dir, side: msg.side ?? 0, length: msg.length, width: msg.width ?? 1 };
  if (inventoryScreen.open && inventoryScreen.mode === msg.kind && at.x === msg.x && at.y === msg.y && at.z === msg.z) {
    inventoryScreen.setContainer(msg);
  }
});
connectTops((msg) => conn.send(msg));
conn.on(S2C.BLUEPRINT_TOP, receiveTop);
conn.on(S2C.CONTAINER_CLOSE, () => {
  if (inventoryScreen.open && CONTAINERS.includes(inventoryScreen.mode)) closeInventory(false);
});
conn.on(S2C.MONKEY, msg => { if (mode === MODE.PLAY) monkeyScreen.receive(msg); });
conn.on(S2C.MERCHANT, msg => { if (mode === MODE.PLAY || !msg.open) merchantScreen.receive(msg); });
conn.on(S2C.ANCIENT, msg => {
  if (mode !== MODE.PLAY) return;
  if (msg.view === 'offer' || msg.view === 'duel') {
    const arena = world?.ancientArenas?.[msg.kind];
    if (arena) stream?.prefetchAround(arena.x, arena.z, arena.radius + CHUNK_SIZE);
  }
  ancientScreen.receive(msg);
});
conn.on(S2C.ANCIENT_FIGHT, msg => ancientEffects.receive(msg.fight));
conn.on(S2C.QUESTS, msg => { if (mode === MODE.PLAY) questScreen.receive(msg); });
conn.on(S2C.MERCHANTS, msg => depotRenderer.set(msg.merchants));
// Private or team-only messages: lookout reports, the merchant, monkeys.
// Only direct feedback ('info', the default) and danger alerts get the big
// centre notice; announcements (the merchant docking, monkeys...)
// only go in the feed at the top right.
const CENTER_NOTICES = new Set([undefined, 'info', 'danger', 'lookout']);
conn.on(S2C.NOTICE, (msg) => {
  if (CENTER_NOTICES.has(msg.kind)) toast.show(msg.text);
  feed.add(msg.text, msg.kind === 'danger' || msg.kind === 'lookout' ? 'elim' : msg.kind === 'merchant' ? 'win' : '');
  if (msg.kind === 'lookout') sounds.alert?.();
});
conn.on(S2C.FURNACE_LIT, (msg) => furnaceEffects?.setLit(msg.x, msg.y, msg.z, msg.lit));
conn.on(S2C.BOILER_LIT, (msg) => fluidRenderer?.setBoilerLit(msg.x,msg.y,msg.z,msg.lit));
conn.on(S2C.FLUID_STATE, (msg) => fluidRenderer?.sync(msg.nodes));

// withSound false skips the break/place sound (a blast's hundreds of
// blocks play only a handful).
function applyBlockChange(msg, withSound = true) {
  if (!world) return;
  // Streamed: only columns held here take changes (others come fresh when
  // fetched); a change in a column the index lacks means it exists now.
  if (stream) {
    const cx = Math.floor(msg.x / CHUNK_SIZE), cz = Math.floor(msg.z / CHUNK_SIZE);
    stream.noteColumn(cx, cz);
    if (!world.columnLoaded(cx, cz)) {
      if (msg.team !== undefined && isDoor(msg.id)) {
        const key = `${msg.x},${doorState(msg.id).upper ? msg.y - 1 : msg.y},${msg.z}`;
        if (msg.team === null) world.doorTeams.delete(key); else world.doorTeams.set(key, msg.team);
      }
      return;
    }
  }
  if (msg.team !== undefined) {
    const door = isDoor(msg.id) ? doorState(msg.id) : doorState(world.getBlock(msg.x, msg.y, msg.z));
    const key = `${msg.x},${door.upper ? msg.y - 1 : msg.y},${msg.z}`;
    if (msg.team === null) world.doorTeams.delete(key);
    else world.doorTeams.set(key, msg.team);
  }
  const oldId = world.getBlock(msg.x, msg.y, msg.z);
  if (withSound && oldId !== BLOCK.AIR && msg.id === BLOCK.AIR) sounds.blockBreak(oldId,
    { x: msg.x + 0.5, y: msg.y + 0.5, z: msg.z + 0.5 }, camera.position);
  if (withSound && oldId === BLOCK.AIR && msg.id !== BLOCK.AIR) sounds.blockPlace(msg.id,
    { x: msg.x + 0.5, y: msg.y + 0.5, z: msg.z + 0.5 });
  if (isFurnace(oldId) && !isFurnace(msg.id)) {
    furnaceEffects?.setLit(msg.x, msg.y, msg.z, false);
  }
  world.setBlock(msg.x, msg.y, msg.z, msg.id);
  if (oldId === BLOCK.QUARRY_STONE || msg.id === BLOCK.QUARRY_STONE) {
    quarryEffects?.changed(msg.x, msg.y, msg.z, msg.id);
  }
}
conn.on(S2C.BLOCK_CHANGE, (msg) => applyBlockChange(msg));
const BLOCK_SOUNDS_PER_MESSAGE = 6;
conn.on(S2C.BLOCK_CHANGES, (msg) => {
  const every = Math.max(1, Math.ceil(msg.changes.length / BLOCK_SOUNDS_PER_MESSAGE));
  msg.changes.forEach((change, i) => applyBlockChange(change, i % every === 0));
});

conn.on(S2C.STATE, (msg) => {
  if (!player) return;
  turretRenderer.sync(msg.turrets);
  dayClock.tick = msg.tick;
  dayClock.at = performance.now();
  flags.setStates(msg.flags);
  for (const e of msg.entities) {
    if (e.id !== player.id) {
      entities.pushSnapshot(e.id, e);
      continue;
    }
    self = e;
    health.set(e.hp, e.maxHp);
    if (mode === MODE.DEAD && !e.dead) leaveDeath(e);
    else if (mode === MODE.PLAY) {
      if (Math.hypot(e.x - player.state.x, e.y - player.state.y, e.z - player.state.z) > 8) player.teleport(e);
      else player.reconcile(e);
    }
  }
});

conn.onClose((event) => {
  loadingController?.abort();
  stopLoading();
  status.textContent = event?.code === 4001 ? 'This server needs the full link with its access key (ask the host).'
    : 'Disconnected from server. Refresh to reconnect.';
  connected = false;
  monkeyScreen.close(false, false);
  fullscreen.stop();music.fadeOut();battleMusic.stop();ancientMusic.stop();ancientEffects.clear();audioMixer.stop();dialogue.stop();chunks?.dispose();fluidRenderer?.dispose();
  showScreen('overlay');
  document.exitPointerLock();
});

let lastTime = performance.now();
let accumulator = 0;

// Block to mine this tick, counting progress the same way the server does. The
// server makes the final call; skipping blocks it would refuse saves bandwidth.
function breakTarget() {
  const tool = heldTool();
  const breakAny = inventoryScreen.creative && inventoryScreen.creativeState.breakAny;
  if (!input.primaryDown || targetPlayer !== null || !target
    || inDragonArena(world, player.state.x, player.state.z)
    || inDragonArena(world, target.x, target.z)
    || inFireSanctum(world, target.x, target.y, target.z)
    || !(breakAny
      ? target.id !== BLOCK.AIR && !isLiquid(target.id) : canBreak(target.id, tool.strength))) {
    breaking = null;
    return null;
  }
  const { x, y, z } = target;
  if (sameBlock(breaking, target)) breaking.ticks = Math.min(breaking.ticks + 1, breakTicks(target.id, tool.speed, breakAny));
  else breaking = { x, y, z, ticks: 1 };
  if (breaking.ticks % 5 === 1) sounds.blockHit(target.id,
    { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, camera.position);
  return { x, y, z };
}

// Air cell against the targeted face, where a right click places a block, and
// that face's normal (ladders need to know which side they hang on).
function placeTarget() {
  if (!target || (target.nx === 0 && target.ny === 0 && target.nz === 0)) return null;
  if (isFlowingWater(target.id) || isLava(target.id) && target.id !== BLOCK.LAVA)
    return { x: target.x, y: target.y, z: target.z, nx: target.nx, ny: target.ny, nz: target.nz };
  const { nx, ny, nz } = target;
  return { x: target.x + nx, y: target.y + ny, z: target.z + nz, nx, ny, nz };
}

// One tick of the crossbow mirror; see Game.stepCrossbow.
function stepCrossbow(held, load, fire) {
  if (!held) {
    loadTicks = 0;
    crossbowLoaded = loadNeedsRelease = false;
  } else if (fire && crossbowLoaded) {
    loadTicks = 0;
    crossbowLoaded = false;
    loadNeedsRelease = load;
  } else if (!load) {
    loadNeedsRelease = false;
    if (!crossbowLoaded) loadTicks = 0;
  } else if (!crossbowLoaded && !loadNeedsRelease && ++loadTicks >= rangedStats(heldStack()).loadTicks) {
    crossbowLoaded = true;
  }
}

// How far the bow in hand is drawn or the crossbow loaded, 0..1.
function drawAmount() {
  const ranged = rangedStats(heldStack());
  if (heldItem() === ITEM.CROSSBOW) return crossbowLoaded ? 1 : Math.min(1, loadTicks / ranged.loadTicks);
  return Math.min(1, drawTicks / ranged.fullDrawTicks);
}

function sameBlock(a, b) {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z;
}

function updateDeathPrompt(now) {
  const ready = now >= respawnAt;
  deathScreen.classList.toggle('ready', ready && !respawnRequested);
  if (respawnRequested) deathPrompt.textContent = 'Respawning…';
  else if (ready) deathPrompt.textContent = eliminated ? 'Click to spectate' : 'Click to respawn';
  else deathPrompt.textContent = `${eliminated ? 'Spectate' : 'Respawn'} in ${Math.ceil((respawnAt - now) / 1000)}…`;
}

function updateFlagHud() {
  const playing = mode === MODE.PLAY;
  grabBar.set(playing ? self.grab : 0);
  if (!playing || self.carrying === null) {
    carryLabel.set('');
    return;
  }
  carryLabel.set(`Carrying ${TEAMS[flagTeams.get(self.carrying)]?.name}'s flag — bring it to your pedestal`);
}

// ---- Spyglass ----
// While looking through it the fog and far plane reach SPYGLASS.viewScale
// times farther, the chunk renderer meshes that far too (kept for a while
// after, so peeking again doesn't reload), a vignette narrows the view and
// the player nearest the crosshair is named, however far away.
const spyglassHud = document.createElement('div');
spyglassHud.id = 'spyglass'; spyglassHud.hidden = true;
const spyglassName = document.createElement('div'); spyglassName.className = 'spyglass-name';
spyglassHud.append(spyglassName);
document.body.append(spyglassHud);
let spyglassView = false, spyglassChunksUntil = 0;
const spyglassDistance = () => Math.min(viewDistance * SPYGLASS.viewScale, SPY_MAX * 1.5);
function updateSpyglass(scoped, now, dir) {
  spyglassView = scoped;
  spyglassHud.hidden = !scoped;
  document.body.classList.toggle('scoped', scoped);
  if (scoped) spyglassChunksUntil = now + 20000;
  const far = now < spyglassChunksUntil ? spyglassDistance() : viewDistance;
  if (chunks && chunks.viewDistance !== far) chunks.setViewDistance(far);
  if (!scoped) return;
  let best = null, bestAngle = SPYGLASS.nametagCone;
  for (const t of entities.playerTargets()) {
    const s = t.state, dx = s.x - camera.position.x, dy = s.y + 1.6 - camera.position.y, dz = s.z - camera.position.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > SPYGLASS.nametagRange || d < 1) continue;
    const angle = Math.acos(Math.max(-1, Math.min(1, (dx * dir.x + dy * dir.y + dz * dir.z) / d)));
    if (angle < bestAngle && !raycastBlock(world, camera.position, { x: dx / d, y: dy / d, z: dz / d }, d - 0.5, isTargetable)) {
      best = { id: t.id, d }; bestAngle = angle;
    }
  }
  if (!best) { spyglassName.hidden = true; return; }
  spyglassName.hidden = false;
  const team = playerTeams.get(best.id);
  spyglassName.textContent = `${nameOf(best.id)} · ${TEAMS[team]?.name ?? ''} team · ${Math.round(best.d)} blocks`;
  spyglassName.style.color = `#${(TEAMS[team]?.color ?? 0xffffff).toString(16).padStart(6, '0')}`;
}

// ---- Merchant Depot placement preview ----
// Holding a depot and aiming at a block: the airship's dock (and its short
// straight lead-in) is outlined where it would go, green when clear, red
// with the blocking block marked when not, with the reason as a prompt; the
// curved route the airship would fly in on is marked out with white dots.
// Drawbridge preview: the cells its bridge will take, green where clear and
// red where something is in the way. While holding one, from where it would
// be placed along the way you face (default length); while its screen is
// open, from the mechanism with its configured direction and length.
let openBridge = null, bridgePreviewKey = null;
function updateDrawbridgePreview(playing) {
  let at = null;
  if (inventoryScreen.open && inventoryScreen.mode === 'drawbridge' && openBridge) at = openBridge;
  else if (playing && heldItem() === BLOCK.DRAWBRIDGE && !monkeyScreen.picking && !benchPicker.picking) {
    const place = placeTarget();
    if (place) {
      const look = lookDirection(player.state.yaw, 0);
      at = { ...place, dir: Math.abs(look.x) > Math.abs(look.z) ? (look.x > 0 ? 1 : 3) : (look.z > 0 ? 2 : 0), side: 1, length: DRAWBRIDGE.defaultLength, width: DRAWBRIDGE.defaultWidth };
    }
  } else openBridge = null;
  if (!at) { if (bridgePreviewKey) { bridgePreviewKey = null; bridgePreview.update(null); } return; }
  bridgePreviewKey = true;
  const list = [];
  for (let i = 1; i <= at.length; i++) for (let lane = 0; lane < (at.width ?? 1); lane++) {
    const pos = drawbridgeCell(at, at.dir, at.side, i, lane), id = world.getBlock(pos.x, pos.y, pos.z);
    list.push({ pos, color: id === BLOCK.AIR || id === BLOCK.BRIDGE_DECK ? 0x30d158 : 0xff453a });
  }
  bridgePreview.update(list);
}

let depotPreviewKey = null, depotPreviewList = null, depotPreviewText = '';
function updateDepotPreview(playing) {
  const place = playing && heldItem() === BLOCK.MERCHANT_DEPOT && !monkeyScreen.picking && !benchPicker.picking ? placeTarget() : null;
  if (!place) {
    if (depotPreviewKey !== null) { depotPreviewKey = null; depotPreview.update(null); pickHint.hidden = true; }
    return;
  }
  const key = `${place.x},${place.y},${place.z}`;
  if (key !== depotPreviewKey) {
    depotPreviewKey = key;
    const check = checkDepotSite(world, place, null);
    depotPreviewList = [];
    if (check.facing !== undefined) {
      const [fx, fz] = DOCK_DIRS[check.facing], px = -fz, pz = fx;
      const span = (s0, s1) => {
        const xs = [place.x + fx * s0 + px * -DOCK.halfWidth, place.x + fx * s1 + px * DOCK.halfWidth];
        const zs = [place.z + fz * s0 + pz * -DOCK.halfWidth, place.z + fz * s1 + pz * DOCK.halfWidth];
        return { x0: Math.min(...xs), x1: Math.max(...xs), y0: place.y - DOCK.below, y1: place.y + DOCK.above,
          z0: Math.min(...zs), z1: Math.max(...zs) };
      };
      const color = check.ok ? 0x30d158 : 0xff453a;
      depotPreviewList.push({ box: span(DOCK.gap, DOCK.gap + DOCK.length - 1), color, solid: true });
      depotPreviewList.push({ box: span(DOCK.gap + DOCK.length, DOCK.gap + DOCK.length + DOCK.leadIn - 1), color: 0xffffff });
      if (check.path) for (let i = 0; i < check.path.length - 1; i += 3) {
        const p = check.path[i];
        depotPreviewList.push({ pos: { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }, color: 0xffffff });
      }
      if (check.blocked) depotPreviewList.push({ pos: check.blocked, color: 0xff453a });
    }
    depotPreviewList.push({ pos: place, color: check.ok ? 0x30d158 : 0xff453a });
    depotPreviewText = check.ok ? 'Airship dock clear: right click to place the Merchant Depot here' : check.reason;
  }
  depotPreview.update(depotPreviewList);
  pickHint.textContent = depotPreviewText; pickHint.hidden = false;
}

function frame(now) {
  const rawDt = Math.max(0, (now - lastTime) / 1000);
  const dt = Math.min(0.1, rawDt);
  lastTime = now;
  accumulator += dt;
  if(!fullscreen.paused&&!loading)input.update(dt);
  accumulator = Math.min(accumulator, TICK_DT * MAX_TICKS_PER_FRAME);

  const playing = connected && mode === MODE.PLAY && !fullscreen.paused && !loading;
  if (!playing) accumulator = 0;
  while (accumulator >= TICK_DT) {
    accumulator -= TICK_DT;
    const controls = input.sample();
    localTick++;
    // Selecting blocks for a monkey: left click selects, right click removes.
    const picking = !!monkeyScreen.picking || ancientScreen.picking || benchPicker.picking;
    if (picking) {
      const picker = ancientScreen.picking ? ancientScreen : benchPicker.picking ? benchPicker : monkeyScreen;
      if (controls.attack && target) picker.choose(target);
      else if (controls.place && target) picker.unchoose(target);
      controls.place = controls.attack = controls.drop = false;
      input.primaryDown = input.secondaryDown = false;
    }
    // Looking through a spyglass (right click held): no attacking or using.
    controls.scope = heldItem() === ITEM.SPYGLASS && input.secondaryDown;
    if (controls.scope) { controls.attack = controls.place = false; input.primaryDown = false; }
    // Right click on an NPC talks to it instead of anything else.
    const targetType = targetPlayer !== null ? entities.entities.get(targetPlayer)?.info.type : null;
    if (controls.place && (targetType === ENTITY_TYPE.NPC || targetType === ENTITY_TYPE.COW && heldItem() === ITEM.WHEAT)) {
      conn.send({ type: C2S.TALK, id: targetPlayer });
      monkeyScreen.talking(targetPlayer);
      controls.place = false;
    }
    // Holding a bow, right click (held) draws it instead of placing or using;
    // holding a crossbow, it loads it, and once loaded either click fires.
    // A grappling hook fires on right click.
    const bow = heldItem() === ITEM.BOW;
    const crossbow = heldItem() === ITEM.CROSSBOW;
    const hook = heldItem() === ITEM.GRAPPLING_HOOK;
    const aiming = bow || crossbow || hook;
    controls.draw = (bow || crossbow) && input.secondaryDown;
    controls.fire = crossbow && crossbowLoaded && (controls.attack || controls.place);
    stepCrossbow(crossbow, controls.draw, controls.fire);
    if (controls.fire) {
      controls.attack = false;
      viewModel.push();
    }
    // The shared physics decides whether it fires (cooldown, flag, already pulling).
    controls.hook = hook && controls.place;
    if (controls.hook && !player.state.grapple && !player.state.carrying && !(player.state.hookCooldown > 1)) viewModel.push();
    controls.eat = !!getItemDef(heldItem()).food && input.secondaryDown && (self?.hp ?? 0) < (self?.maxHp ?? Infinity);
    if (controls.eat) controls.place = false;
    controls.glide = heldItem() === ITEM.GLIDER && input.secondaryDown;
    if (controls.glide) controls.place = false;
    controls.rift = heldItem() === ITEM.RIFT_ORB && controls.place;
    if (controls.rift) { controls.place = false; viewModel.push(); }
    // Right click with a fishing rod casts, or reels in what is out; with a
    // loot crate, opens it (the server decides everything).
    controls.fish = isRod(heldItem()) && controls.place && !(target && stationKind(target.id));
    if (controls.fish) { controls.place = false; viewModel.push(); }
    controls.crate = !!getItemDef(heldItem()).crate && controls.place && !(target && stationKind(target.id));
    if (controls.crate) controls.place = false;
    // Right click with a grenade throws it (the server applies the cooldown).
    controls.grenade = heldItem() === ITEM.GRENADE && controls.place && !(target && stationKind(target.id));
    if (controls.grenade) { controls.place = false; viewModel.push(); }
    controls.spawnEgg = getItemDef(heldItem()).mobType && controls.place && target
      ? { x: target.x, y: target.y, z: target.z } : null;
    if (controls.spawnEgg) { controls.place = false; viewModel.push(); }
    if (controls.draw) {
      if (localTick >= drawReadyAt) drawTicks++;
    } else {
      if (drawTicks >= rangedStats(heldStack()).minDrawTicks) drawReadyAt = localTick + BOW_COOLDOWN_TICKS;
      drawTicks = 0;
    }
    // Any click swings the arm; it only punches with a player under the crosshair.
    if (controls.attack) viewModel.swing();
    controls.attack = controls.attack && (targetPlayer !== null
      || inDragonArena(world, player.state.x, player.state.z));
    controls.breaking = picking ? null : breakTarget();
    // Right click on a workbench, furnace or chest opens its screen instead of placing.
    const changingFace=controls.place&&target&&configurableFluidFaces(fluidKind(target.id))
      &&controls.crouch;
    const placingWhileCrouched=placesThroughInteraction(controls.crouch,heldItem());
    const station = controls.place && target && !changingFace && !placingWhileCrouched && stationKind(target.id);
    if (station) {
      const at = { x: target.x, y: target.y, z: target.z };
      if (CONTAINERS.includes(station)) conn.send({ type: C2S.OPEN_CONTAINER, ...at });
      openInventory(station, at);
      controls.place = false;
    }
    // Right click on a door opens or closes it instead of placing.
    const tilling = getItemDef(heldItem()).tool === 'hoe' && (target?.id === BLOCK.GRASS || target?.id === BLOCK.DIRT);
    // Levers, buttons, clocks, delay gates and extenders are used (switched or set) too.
    const signalUse = SIGNAL_USABLE.includes(signalInfo(target?.id)?.kind);
    const useTarget = controls.place && target && (changingFace || tilling || isMatureCrop(target.id)
      || (!placingWhileCrouched && (isDoor(target.id) || signalUse))
      || (getItemDef(heldItem()).tool === 'lighter' && !!getBlockDef(target.id).ignite)
      || ((target.id === BLOCK.WATER || target.id === BLOCK.LAVA) && heldItem() === ITEM.EMPTY_BUCKET));
    controls.use = useTarget ? { x: target.x, y: target.y, z: target.z,
      nx:target.nx,ny:target.ny,nz:target.nz } : null;
    controls.place = controls.place && !useTarget && !aiming ? placeTarget() : null;
    if (aiming) controls.use = null;
    const held = heldItem();
    const placing = controls.place && held !== null && (getItemDef(held).block !== null || getItemDef(held).places);
    if (useTarget || placing) viewModel.push();
    conn.send({ type: C2S.INPUT, ...player.tick(controls) });
  }

  const pos = player.renderPosition(accumulator / TICK_DT);
  if (document.body.classList.contains('spectating')) {
    if (mode === MODE.SPECTATE && input.locked && !fullscreen.paused && !loading) freeCamera.update(dt, input);
    const f = freeCamera.position;
    camera.position.set(f.x, f.y, f.z);
  } else {
    // Ease the eyes down and up when crouching.
    eyeOffset += (eyeHeight(player.state) - eyeOffset) * Math.min(1, dt * EYE_EASE);
    camera.position.set(pos.x, pos.y + eyeOffset, pos.z);
  }
  camera.rotation.set(input.pitch, input.yaw, 0);

  const dir = lookDirection(input.yaw, input.pitch);
  // Mine decorations normally, but aim combat through them on the client
  // as well as the server. Most frames need just the one shared block ray.
  const miningBlock=playing?raycastBlock(world,camera.position,dir,REACH_DISTANCE,(id)=>isTargetable(id)&&!isLiquid(id)):null;
  const combatBlock=miningBlock&&!getBlockDef(miningBlock.id).blocksAttack
    ?raycastBlock(world,camera.position,dir,REACH_DISTANCE,blocksAttack):miningBlock;
  const hit=playing?raycastPlayers(camera.position,dir,combatBlock?combatBlock.t:REACH_DISTANCE,
    entities.attackTargets(),(p)=>playerBoxOf(p.state)):null;
  targetPlayer=hit?hit.player.id:null;
  // Only buckets target water. Other actions reach the block behind it.
  const bucket=heldItem()===ITEM.EMPTY_BUCKET||heldItem()===ITEM.WATER_BUCKET||heldItem()===ITEM.LAVA_BUCKET;
  target=hit?null:bucket&&playing?raycastBlock(world,camera.position,dir,REACH_DISTANCE,isTargetable):miningBlock;
  // Aiming at a pipe: the machine connection crouch-right-click would change.
  const pipeFaces=target?.id===BLOCK.BRONZE_PIPE ? fluidRenderer?.modeAt(target.x,target.y,target.z) : undefined;
  const pipeFace=pipeFaces ? chosenPipeFace(world,target.x,target.y,target.z,dir,fluidKind) : -1;
  const pipeMode=pipeFace>=0 ? pipeFaces[pipeFace] : undefined;
  // While selecting blocks, and while a Fisherman's screen is open (its cast arrow).
  // The Blueprint Workbench's selection box while its screen is open.
  const benchOpen = inventoryScreen.open && inventoryScreen.mode === 'blueprintBench';
  const bench = benchOpen ? benchBox(inventoryScreen.machine.benchView, inventoryScreen.at, inventoryScreen.machine.benchTab) : null;
  selectionOutlines.update(ancientScreen.picking ? ancientScreen.outlines()
    : monkeyScreen.picking || (monkeyScreen.open && ['fisherman', 'builder', 'rancher'].includes(monkeyScreen.draft?.role)) ? monkeyScreen.outlines()
      : bench ? [{ box: bench, color: 0x3d8bff, solid: true }] : null);
  // A workbench's build job while its screen, one of its Builders' screens or
  // its placement pick is open.
  const benchView = benchOpen ? inventoryScreen.machine.benchView : null;
  ghostBlocks.update(benchPicker.picking ? benchPicker.ghostCells()
    : monkeyScreen.open || monkeyScreen.picking ? monkeyScreen.ghosts(world, camera.position)
      : benchView?.job && benchView.blueprint ? benchGhosts.cells(world, benchView.blueprint, benchView.job, !!benchView.blueprint.clear, camera.position) : null);
  pipeModeHint.hidden=!(playing&&pipeMode!==undefined);
  if(!pipeModeHint.hidden)pipeModeHint.textContent=`${getBlockDef(world.getBlock(target.x+FLUID_FACES[pipeFace][0],target.y+FLUID_FACES[pipeFace][1],target.z+FLUID_FACES[pipeFace][2])).name.toUpperCase()} CONNECTION: ${pipeMode===1?'INPUT':pipeMode===2?'OUTPUT':'AUTOMATIC'} · Shift + Right-click`;
  // Looking away (or the block breaking) resets progress, as on the server.
  if (!sameBlock(breaking, target)) breaking = null;
  highlight.update(target, breaking ? breaking.ticks / breakTicks(target.id, heldTool().speed, inventoryScreen.creative && inventoryScreen.creativeState.breakAny) : 0);
  checkContainer();

  if (explosionEffects.shake > 0) {
    const amount = explosionEffects.shake * 0.5;
    camera.position.x += (Math.random() - 0.5) * amount;
    camera.position.y += (Math.random() - 0.5) * amount;
    camera.position.z += (Math.random() - 0.5) * amount;
  }
  if (now < shakeUntil) {
    const amount = SHAKE_AMOUNT * (shakeUntil - now) / SHAKE_MS;
    camera.position.x += (Math.random() - 0.5) * 2 * amount;
    camera.position.y += (Math.random() - 0.5) * 2 * amount;
    camera.position.z += (Math.random() - 0.5) * 2 * amount;
  }
  if (mode === MODE.DEAD) updateDeathPrompt(now);
  resumeHint.hidden = !(lockable() && currentScreen === null && !input.locked);
  saveNow.hidden = !(connected && player && !loading && (mode === MODE.PLAY || mode === MODE.SPECTATE || mode === MODE.DEAD));
  updateFlagHud();

  hotbar.select(input.slot);
  // Zoom in a little as a bow is drawn or while a crossbow is loaded; a
  // spyglass zooms far in, sees farther and narrows the view.
  const scoped = playing && heldItem() === ITEM.SPYGLASS && input.secondaryDown;
  updateSpyglass(scoped, now, dir);
  const fov = scoped ? SPYGLASS.fov : FOV - DRAW_ZOOM * (playing ? drawAmount() : 0);
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * Math.min(1, dt * (scoped ? 18 : 12));
    camera.updateProjectionMatrix();
  }
  input.lookScale = camera.fov / FOV;
  updateDepotPreview(playing);
  updateDrawbridgePreview(playing);
  questScreen.update(dt);
  depotRenderer.update(dt);

  if (debug.enabled) chunks.world.renderTimings ??= new TerrainTimings();
  else if (chunks.world.renderTimings) chunks.world.renderTimings = null;
  const ancientKind = inAncientArena(world, camera.position.x, camera.position.z);
  chunks.setLodSuspended(!!ancientKind);
  stream?.update(camera.position.x, camera.position.z, chunks.viewDistance, camera);
  chunks.update(camera.position.x, camera.position.z, camera);
  graphics.frame(rawDt, playing && document.visibilityState === 'visible', chunks.idle);
  if(loading) {
    const [got,need,done]=stream?.progressAround(camera.position.x,camera.position.z,LOADING_RADIUS,chunks.detailedColumns)??[1,1,1];
    updateLoading(100*(LOBBY_MEDIA.serverProgressWeight+LOBBY_MEDIA.localProgressWeight*(need?got/need:1)+LOBBY_MEDIA.meshProgressWeight*(need?done/need:1)));
    if(chunks.error){stopLoading();status.textContent=`Could not render the world: ${chunks.error.message}`;}
    else if(got===need&&done===need){stopLoading();music.fadeOut();audioMixer.start(world);status.textContent='Click to play';showScreen(mode===MODE.DEAD?'death':mode===MODE.ENDED?'end':'overlay');}
  }
  clouds?.update(dt, camera);
  // Day and night, from the match clock.
  let audioDayTime = 0;
  if (dayClock) {
    const ticks = dayClock.tick - dayClock.baseTick + Math.min(1, (now - dayClock.at) / 1000 * TICK_RATE);
    // Held by creative "Freeze time": the clock stays where the server put it.
    const time = dayClock.frozen ? dayClock.baseTime : (dayClock.baseTime + ticks / (DAY_LENGTH * TICK_RATE)) % 1;
    audioDayTime = time;
    const inArena = !!world && inDragonArena(world, camera.position.x, camera.position.z);
    // In an Ancient Monkey's duel arena: its element's sky, fog and song.
    sky.update(time, camera, inArena, ancientKind ? ANCIENTS[ancientKind] : null);
    ancientMusic.setArena(ancientKind);
    if (clouds) clouds.visible = !inArena && !ancientKind;
    bossRenderer.setArena(inArena);
    battleMusic.setActive(inArena && bossRenderer.state?.status === 'active');
    chunks.daylight.value=LIGHTING.nightSky+(LIGHTING.daySky-LIGHTING.nightSky)*sky.daylight;
    chunks.daylight.tint.value.copy(sky.light.color);
    setViewDistance(scene, camera, spyglassView ? spyglassDistance() : viewDistance, sky.fogScale, ancientKind ? 0 : lodDistance);
    clouds?.setTint(sky.tint);
  }
  const underwater = updateUnderwater();
  particles?.update(dt, camera, renderer, { day: sky.daylight, hidden: underwater || !dayClock
    || inAncientArena(world, camera.position.x, camera.position.z) || (!!world && inDragonArena(world, camera.position.x, camera.position.z)) });
  furnaceEffects?.update(dt, camera.position, chunks.viewDistance);
  fluidRenderer?.update(dt);
  quarryEffects?.update(dt, camera.position, chunks.viewDistance);
  explosionEffects.update(dt);
  drawbridgeEffects.update(dt);
  stormEffects?.update(dt, camera.position, mode === MODE.PLAY || mode === MODE.SPECTATE);
  coreEffects?.update(dt, camera, mode === MODE.PLAY || mode === MODE.SPECTATE);
  portals.update(dt, camera);
  arenaEffects.update(dt, camera, !!world && inDragonArena(world, camera.position.x, camera.position.z));
  if (world?.dragonArena) bossRenderer.update(dt, camera, world,
    dayClock ? dayClock.tick + (now - dayClock.at) / 1000 * TICK_RATE : 0);
  battleMusic.update(dt);
  ancientMusic.update(dt);
  ancientEffects.update(dt, camera, player?.state ?? null);
  entities.update(dt, world, chunks.daylight, camera);
  fishingEffects.update(dt, entities, self?.id ?? null, viewModel, camera);
  turretRenderer.update(dt,world,chunks.daylight);
  audioMixer.update(dt, camera.position, input.yaw, audioDayTime);
  sounds.update(dt, camera.position, player.state, world, entities,
    input.doubleTapSprint || input.keys.has(SPRINT_KEY), mode === MODE.PLAY && connected && !loading);
  flags.update(dt, player.id, pos);
  // The hook's rope runs from about the right hand to where it caught.
  const grapple = playing ? player.state.grapple : null;
  grappleLine.update(grapple && { x: camera.position.x + Math.cos(input.yaw) * 0.3,
    y: camera.position.y - 0.4, z: camera.position.z - Math.sin(input.yaw) * 0.3 }, grapple);
  // Frost from an Ice Sword hit rims the screen while it slows you.
  document.body.classList.toggle('frosted', playing && player.state.slowTicks > 0);
  postFx.render(scene, camera);
  const { calls: drawCalls, triangles } = renderer.info.render;
  if (playing && !inventoryScreen.open) {
    const s = player.state;
    viewModel.update(dt, {
      look: { yaw: input.yaw, pitch: input.pitch },
      speed: s.onGround ? Math.hypot(s.vx, s.vz) : 0,
      mining: breaking !== null,
      held: heldItem(),
      draw: drawAmount(),
      gliding: s.gliding,
    });
    viewModel.render(renderer, world, camera.position, chunks.daylight, dt);
  }
  inventoryScreen.render(dt, heldItem());

  if (debug.enabled) debug.update({
    position: pos,
    chunks: chunks.loadedCount,
    calls: drawCalls,
    triangles,
    timings: chunks.world.renderTimings,
    players: entities.playerTargets().length + 1,
    id: player.id,
    seed,
    target: target && `${getBlockDef(target.id).name} ${target.x} ${target.y} ${target.z}`,
  });
}
