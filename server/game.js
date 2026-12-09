import { Garrison } from './goblins/garrison.js';
import { GOBLINS, roleOf, boxOf as goblinBox } from '../shared/goblins/life.js';
import { generationProgress } from '../shared/generationProgress.js';
import { FortressTraps, isGoblin } from './fortressTraps.js';
// Authoritative game state. Two phases: a lobby where players pick a name and
// color and ready up, then a match with the world, players and the fixed-rate
// tick loop. A match runs until the server stops; players who connect during it
// can reclaim a disconnected player by name or wait on the in-progress screen.

import {
  TICK_RATE, MAX_QUEUED_INPUTS, PLAYER_HEIGHT,
  REACH_DISTANCE, HOTBAR_SIZE, ITEM_SIZE, TOWER_MIN_HEIGHT,
  BOW_COOLDOWN, ARROW_SPEED, ARROW_DAMAGE, ARROW_KNOCKBACK, ARROW_GRAVITY,
  CROSSBOW_ARROW_SPEED, CROSSBOW_ARROW_DAMAGE, CROSSBOW_ARROW_GRAVITY, ROPE_LENGTH,
  COW_HERD_AREA, COW_HERD_SIZE, COW_WIDTH, COW_PANIC_TIME, COW_DROPS, COW_TEMPT_RANGE, COW_TEMPT_HEIGHT, ITEM_PICKUP_RADIUS, ITEM_PICKUP_DELAY,
  DRAGON_FIRE_DAMAGE, DRAGON_DROPS,
  ITEM_THROW_PICKUP_DELAY, ITEM_THROW_SPEED, ITEM_POP_SPEED,
  MAX_HP, REGEN_DELAY, REGEN_INTERVAL, EAT_TIME, FOOD_HEAL_TIME, HIT_TOLERANCE,
  KNOCKBACK_SPEED, KNOCKBACK_UP, RESPAWN_DELAY, KILL_CREDIT_TIME, FALL_SAFE_DISTANCE,
  FLAG_RETURN_TIME, FLAG_TOUCH_RADIUS, DRAGON_LEASH, CRAWLER_DROPS, EEL_BAND, EEL_DROPS,
  EEL_GLIDE_BREAK, CRAWLER_DAMAGE, EEL_DAMAGE,
  DAY_LENGTH, DAY_START, BIOME_SETTINGS,
  SAPLING_DROP_CHANCE, TREE_SETTINGS, ARROW_DRAG, CREATIVE_SPEED, ELEMENTAL, FARMING, SAVES,
} from '../shared/config.js';
import {
  BLOCK, branchBoxes, blocksAttack, isSolid, isWater, isLava, isLiquid, isFlowingWater, isTargetable, canBreak, breakTicks, getBlockDef, FACING_DIRS, facingOf, facedBlock, fluidKind,
  ladderBlock, isLadder, ladderFacing, doorBlock, isDoor, doorState,
  isCrop, isMatureCrop, cropAt, blockDrops, CROPS,
} from '../shared/blocks.js';
import { getItemDef, ITEM, itemToughness, HAZARD, creativeItemIds } from '../shared/items.js';
import { accessoryDef } from '../shared/accessories.js';
import { eggForItem } from '../shared/mobEggs.js';
import { RIFT_ORB } from '../shared/accessories.js';
import { getRecipe, ANVIL_REROLL_COST } from '../shared/recipes.js';
import { canHaveMods } from '../shared/modifiers.js';
import { FROST } from '../shared/tools.js';
import { Chest, createContainer } from './containers.js';
import { clickSlot, sortSlots } from './inventory.js';
import { Arrow } from './arrow.js';
import { RiftOrbProjectile } from './riftOrb.js';
import { Cow, Herd, COW_BOX } from './cow.js';
import { COW_BABY, BLUEPRINT } from '../shared/config.js';
import { Dragon, DRAGON_BOX, dragonSmashable } from './dragon.js';
import { invalidateDragonSurface } from './dragonSurface.js';
import { Crawler, CRAWLER_BOX } from './crawler.js';
import { VoidEel, EEL_BOX, underBlockSpot } from './eel.js';
import { canStand } from './pathfind.js';
import { generateWorld, parseSeed, WORLD_SIZES, DEFAULT_WORLD_SIZE } from '../shared/worldgen.js';
import { DEFAULT_CORE, isCoreChoice, coreById } from '../shared/cores/index.js';
import { keepAt, flagHome, mulberry32, KEEP_REACH } from '../shared/structures.js';
import {
  stepPlayer, stepItem, playerOverlapsBlock, createPlayerState, playerBoxOf, eyeHeight, isOnLadder, isInWater,
  playerFitsAt,
} from '../shared/physics.js';
import { lookDirection, raycastBlock, raycastPlayers } from '../shared/raycast.js';
import {
  C2S, S2C, PHASE, MAX_NAME_LENGTH, DEATH_CAUSE, FLAG_STATE, FLAG_EVENT, TEAMS,
} from '../shared/protocol.js';
import { Player, GRAB_TICKS, CAPTURE_TICKS } from './player.js';
import { Flag } from './flag.js';
import { ItemEntity } from './item.js';
import { WaterSimulation } from './water.js';
import { LavaSimulation } from './lava.js';
import { LeafDecay } from './leafDecay.js';
import { readSave, writeSave, listSaves } from './save.js';
import { Farming } from './farming.js';
import { SaplingGrowth } from './saplings.js';
import { QuarryRegrowth } from './quarry.js';
import { FluidSystem, fluidFace } from './fluids.js';
import { configurableFluidFaces, chosenPipeFace } from '../shared/fluidFaces.js';
import { EntityInterest } from './entityInterest.js';
import { MonkeyWorkers, WorkMonkey } from './monkeyWorkers.js';
import { teamArrowTargets } from './hostility.js';
import { MerchantSystem, SkyMerchant } from './merchants.js';
import { QuestBook, loadSeen } from './quests.js';
import { Explosives } from './explosives.js';
import { Spikes } from './spikes.js';
import { Fishing } from './fishing.js';
import { isBait, isRod } from '../shared/fishing.js';
import { rollTable } from '../shared/loot.js';
import { ChunkLoading } from './chunkLoading.js';
import { TurretController } from './turrets.js';
import { turretType } from '../shared/turrets.js';
import { assignMobSteering, steerGround, resolveMobOverlaps } from './mobSteering.js';
import { Npc, npcLine } from './npcs.js';
import { TeamProgress } from './teamProgress.js';
import { NPC } from '../shared/config.js';
import { NPC_KIND, NPC_DEFS } from '../shared/npcs.js';
import { inDragonArena, inFireSanctum } from '../shared/fireTempleArena.js';
import { FIRE_TEMPLE, DRAGON_ARENA } from '../shared/config.js';
import { DragonLord } from './dragonLord.js';
import { AncientSystem } from './ancients.js';
import { inAncientArena, isAncient } from '../shared/ancients.js';
import { appendFileSync } from 'node:fs';
import { MONKEY_GAMES } from '../shared/monkeys.js';
import { SignalSystem } from './signals.js';
import { signalInfo } from '../shared/signals.js';
import { BlueprintSystem } from './blueprints.js';
import { WorldStreamer } from './worldStream.js';

// Runs fn, logging instead of throwing, so one error can't crash the server.
function guard(label, fn) {
  try { fn(); } catch (err) {
    const line = `[${new Date().toISOString()}] ${label}: ${err?.stack ?? err}\n`;
    console.error(line);
    try { appendFileSync('server-errors.log', line); } catch {}
  }
}

const NEIGHBOURS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// Server checks reach against the block center using a slightly stale position,
// so allow the center-to-corner distance plus some movement lag.
const REACH_SLACK = 1.5;
const MAX_SEED_LENGTH = 64;

const ticks = (seconds) => Math.round(seconds * TICK_RATE);
const EAT_TICKS = ticks(EAT_TIME);
// Everything the creative inventory offers (pick block may hand out any of them).
const CREATIVE_ITEMS = new Set(creativeItemIds());
const RESPAWN_DELAY_TICKS = ticks(RESPAWN_DELAY);
const KILL_CREDIT_TICKS = ticks(KILL_CREDIT_TIME);
const BOW_COOLDOWN_TICKS = ticks(BOW_COOLDOWN);
const COW_PANIC_TICKS = ticks(COW_PANIC_TIME);
const FLAG_RETURN_TICKS = ticks(FLAG_RETURN_TIME);
// While mining, other players see a swing this often.
const BREAK_SWING_TICKS = 5;

// { x, y, z } with integer coordinates inside the world, or null.
function parseBlockPos(world, pos) {
  if (!pos || typeof pos !== 'object') return null;
  const { x, y, z } = pos;
  if (![x, y, z].every(Number.isInteger) || !world.inBounds(x, y, z)) return null;
  return { x, y, z };
}

// A BlockPos plus the face it was placed against: n is the targeted face's
// normal (one axis ±1), or all zero if missing or malformed.
function parsePlace(world, place) {
  const pos = parseBlockPos(world, place);
  if (!pos) return null;
  const n = [place.nx, place.ny, place.nz];
  const valid = n.every((v) => v === -1 || v === 0 || v === 1) && Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) === 1;
  const [nx, ny, nz] = valid ? n : [0, 0, 0];
  return { ...pos, nx, ny, nz };
}

// A full solid cube (not a closed door), which ladders and doors can rest on.
function isSupport(id) {
  return isSolid(id) && !isDoor(id);
}

// Collapses whitespace and trims to the length limit; null if nothing is left.
function cleanName(name) {
  if (typeof name !== 'string') return null;
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) || null;
}

// Names are unique ignoring case, and reclaiming matches the same way.
function sameName(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

function sendTo(socket, msg) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(msg));
}

function isLocalAddress(address) {
  return address === '::1' || /^127\./.test(address ?? '') || /^::ffff:127\./.test(address ?? '');
}

// Containers only the team that placed them can open or use (kind -> name).
const TEAM_LOCKED = { drawbridge: 'drawbridge', blueprintBench: 'workbench' };

export class Game {
  constructor() {
    this.entityInterest=new EntityInterest();
    this.chunkLoading = new ChunkLoading();
    this.phase = PHASE.LOBBY;
    // Ids for lobby members, players and entities. A member keeps its id as a player.
    this.nextId = 1;
    this.tick = 0;
    this.dayOffset = 0;
    // The world clock while creative "Freeze time" holds it (see clock()), else null.
    this.frozenClock = null;

    // Lobby phase: id -> { id, session, name, color, ready }, in join order.
    this.members = new Map();
    this.hostId = null;
    // World size key from WORLD_SIZES, picked by the host.
    this.worldSize = DEFAULT_WORLD_SIZE;
    // The central core the host picked ('random': the seed picks); worldCore
    // is the one the match's world actually has.
    this.coreChoice = DEFAULT_CORE;
    this.worldCore = null;

    // Match phase.
    this.seed = null;
    this.playerCount = 0;
    this.world = null;
    this.water = null;
    this.leafDecay = null;
    this.saplings = null;
    this.quarry = null;
    this.turretController = null;
    // Flags by owner id, and the last player standing once the match is decided.
    this.flags = new Map();
    this.winnerId = null;
    // Every block changed since generation, "x,y,z" -> id, sent to players on join.
    this.blockChanges = new Map();
    this.pendingBlockChanges = new Map();
    this.players = new Map();
    // Dropped items and flying or stuck arrows by entity id. They share the
    // id space with players.
    this.items = this.chunkLoading.entityMap();
    this.arrows = this.chunkLoading.entityMap();
    this.riftOrbs = this.chunkLoading.entityMap();
    this.cows = this.chunkLoading.entityMap();
    this.dragons = this.chunkLoading.entityMap();
    // Crawlers and Void Eels by entity id.
    this.mobs = this.chunkLoading.entityMap();
    // Wise and Ancient Monkeys by entity id; what each team has done, for hints.
    this.npcs = this.chunkLoading.entityMap();
    this.boss = null;
    // Ancient Monkeys: duels, claiming, defense and raids (server/ancients.js).
    this.ancients = null;
    this.teamProgress = new TeamProgress();
    this.portals = new Map();
    // Sessions on the "match in progress" screen.
    this.spectators = new Set();
  }

  start() {
    // One bad tick or message must not take the whole match down: log the
    // stack (console and server-errors.log) and carry on.
    setInterval(() => guard('tick', () => this.update()), 1000 / TICK_RATE);
  }

  // A socket stays anonymous until its HELLO; after that it is exactly one of
  // a lobby member, a spectator or a match player.
  connect(socket, remoteAddress) {
    const session = { socket, greeted: false, member: null, player: null, spectating: false,
      localHost: isLocalAddress(remoteAddress), creative: false };
    socket.on('message', (data) => guard('message', () => this.handleMessage(session, data)));
    socket.on('close', () => guard('disconnect', () => this.disconnect(session)));
    return session;
  }

  disconnect(session) {
    const { member, player } = session;
    if (member) {
      this.members.delete(member.id);
      if (this.hostId === member.id) this.hostId = this.members.keys().next().value ?? null;
      console.log(`${member.name} left the lobby (${this.members.size} in lobby)`);
      this.broadcastLobby();
    }
    if (player && player.socket === session.socket) {
      // A flag can't sit on someone who isn't playing.
      if (player.carrying) this.dropFlag(player);
      this.stowCursor(player);
      player.attach(null);
      console.log(`${player.name} disconnected; can be reclaimed`);
      this.broadcastMatchInfo();
    }
    this.spectators.delete(session);
  }

  handleMessage(session, data) {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    switch (msg.type) {
      case C2S.HELLO:
        this.hello(session, msg);
        break;
      case C2S.LOBBY_UPDATE:
        if (session.member) this.updateMember(session.member, msg);
        break;
      case C2S.START_MATCH:
        if (session.member) this.startMatch(session.member, msg);
        break;
      case C2S.RECLAIM:
        if (session.spectating && !this.reclaim(session, cleanName(msg.name))) {
          sendTo(session.socket, { type: S2C.ERROR, message: 'That player is not available to reclaim.' });
        }
        break;
      case C2S.INPUT:
        if (session.player) this.queueInput(session.player, msg);
        break;
      case C2S.CHUNK_REQUEST:
        if (session.player && this.stream) this.stream.request(session.socket, msg);
        break;
      case C2S.RESPAWN:
        if (session.player) this.respawn(session.player);
        break;
      case C2S.INVENTORY_CLICK:
        if (session.player) this.inventoryClick(session.player, msg);
        break;
      case C2S.INVENTORY_CLOSE:
        if (session.player) {
          session.player.viewing = null;
          this.stowCursor(session.player);
        }
        break;
      case C2S.OPEN_CONTAINER:
        if (session.player) this.openContainer(session.player, msg);
        break;
      case C2S.CRAFT:
        if (session.player) this.craft(session.player, msg);
        break;
      case C2S.INVENTORY_SORT:
        if (session.player) this.sortInventory(session.player, msg);
        break;
      case C2S.ANVIL_REROLL:
        if (session.player) this.anvilReroll(session.player, msg);
        break;
      case C2S.CREATIVE_TOGGLE:
        this.toggleCreative(session);
        break;
      case C2S.CREATIVE_ACTION:
        this.creativeAction(session, msg.action, msg.value);
        break;
      case C2S.ANCIENT_ACTION:
        if (session.player) this.ancients?.action(session.player, msg);
        break;
      case C2S.TALK:
        if (session.player) this.talk(session.player, msg.id);
        break;
      case C2S.MONKEY_ACTION:
        if(session.player)this.monkeys?.action(session.player,msg);
        break;
      case C2S.MERCHANT_ACTION:
        if (session.player) this.merchants?.action(session.player, msg);
        break;
      case C2S.QUEST_ACTION:
        if (session.player) this.quests?.action(session.player, msg);
        break;
      case C2S.MACHINE_ACTION:
        if (session.player) this.machineAction(session.player, msg);
        break;
      case C2S.BLUEPRINT_TOP: {
        const top = session.player && this.blueprints.topView(msg.id);
        if (top) this.send(session.player, { type: S2C.BLUEPRINT_TOP, id: msg.id, ...top });
        break;
      }
      case C2S.FISHING_BAIT:
        // The bait this player's rods use (kept with their inventory).
        if (session.player && isBait(msg.item)) {
          session.player.inventory.bait = msg.item; session.player.inventoryDirty = true;
          this.teamProgress.discover(session.player.team, 'baitChosen');
        }
        break;
      case C2S.SAVE_GAME:
        // Any match player can save now (the same file autosaves overwrite).
        if (session.player && this.tick - (this.lastManualSave ?? -Infinity) >= TICK_RATE * 2) {
          this.lastManualSave = this.tick;
          const ok = !!this.save();
          this.broadcast({ type: S2C.ANNOUNCE, text: ok ? `${session.player.name} saved the game` : 'Saving failed' });
        }
        break;
    }
  }

  hello(session, msg) {
    if (session.greeted) return;
    session.greeted = true;
    const name = cleanName(msg.name);
    if (this.phase === PHASE.LOBBY) this.joinLobby(session, name);
    else if (!this.reclaim(session, name)) this.spectate(session);
  }

  toggleCreative(session) {
    if (!session.localHost || (!session.member && !session.player)) return;
    session.creative = !session.creative;
    if (session.player) {
      const player = session.player;
      player.creative = session.creative;
      player.state.creative = player.creative;
      if (!player.creative) {
        player.state.flying = false;
        player.immortal = false;
        player.invisible = false;
        player.breakAny = false;
        player.infiniteItems = false;
        player.state.creativeSpeed = 1;
      }
    }
    this.sendCreativeState(session);
  }

  sendCreativeState(session) {
    sendTo(session.socket, { type: S2C.CREATIVE, enabled: !!session.creative,
      immortal: !!session.player?.immortal, flying: !!session.player?.state.flying,
      invisible: !!session.player?.invisible, breakAny: !!session.player?.breakAny,
      infiniteItems: !!session.player?.infiniteItems,
      speed: session.player?.state.creativeSpeed ?? 1 });
  }

  creativeAction(session, action, value) {
    const player = session.player;
    if (!session.localHost || !session.creative || !player?.creative || player.dead) return;
    if (action === 'captureLobby') {
      sendTo(session.socket,{type:S2C.CAPTURE_LOBBY});
      return;
    }
    if (action === 'toggleImmortal') player.immortal = !player.immortal;
    else if (action === 'toggleInvisible') player.invisible = !player.invisible;
    else if (action === 'toggleFlight') player.state.flying = !player.state.flying;
    else if (action === 'toggleBreakAny') player.breakAny = !player.breakAny;
    else if (action === 'toggleInfinite') player.infiniteItems = !player.infiniteItems;
    else if (action === 'maxGoblinFortress') { this.garrison?.construction?.completeAll(); return; }
    else if (action === 'pickBlock') { this.pickBlock(player, value); return; }
    else if (action === 'setSpeed') {
      if (!Number.isFinite(value)) return;
      player.state.creativeSpeed = Math.min(CREATIVE_SPEED.max, Math.max(CREATIVE_SPEED.min,
        Math.round(value / CREATIVE_SPEED.step) * CREATIVE_SPEED.step));
    }
    else if (action === 'setDay' || action === 'setNight') {
      // Forward to the next noon or midnight, so the day count (merchant
      // visits and stock) keeps running forward. Frozen, it stays there.
      const now = this.clock();
      let target = Math.floor(now) + (action === 'setDay' ? 0.25 : 0.75);
      if (target <= now) target++;
      this.setClock(target);
    } else if (action === 'toggleFreezeTime') {
      // Holds the one world clock (sky, night behaviour, merchant days) for
      // the whole match; unfrozen, it carries on from where it was held.
      const now = this.clock();
      this.frozenClock = this.frozenClock === null ? now : null;
      this.setClock(now);
    } else return;
    this.sendCreativeState(session);
  }

  // Creative middle click (like Minecraft): `value` is { item, slot }, the
  // block's item (itemForBlock) and the hotbar slot it goes to. The client
  // already switched to it if it was in the hotbar; otherwise one from the
  // rest of the inventory is swapped into that slot, or a full stack of it
  // replaces what's there.
  pickBlock(player, value) {
    const item = value?.item, slot = value?.slot;
    if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SIZE || !CREATIVE_ITEMS.has(item)) return;
    const slots = player.inventory.slots;
    if (slots[slot]?.item !== item) {
      const from = slots.findIndex((s, i) => i >= HOTBAR_SIZE && s?.item === item && !s.mods?.length);
      if (from >= 0) [slots[slot], slots[from]] = [slots[from], slots[slot]];
      else slots[slot] = { item, count: getItemDef(item).maxStack };
      player.inventoryDirty = true;
    }
  }

  // ---- Lobby ----

  nameTaken(name, except = null) {
    for (const m of this.members.values()) {
      if (m !== except && sameName(m.name, name)) return true;
    }
    return false;
  }

  joinLobby(session, name) {
    if (this.members.size >= TEAMS.length * 4) {
      sendTo(session.socket, { type: S2C.ERROR, message: 'The lobby is full.' });
      return;
    }
    const id = this.nextId++;
    if (!name || this.nameTaken(name)) {
      let n = id;
      while (this.nameTaken(`Player ${n}`)) n++;
      name = `Player ${n}`;
    }
    const team = [...TEAMS.keys()].reduce((best, i) =>
      [...this.members.values()].filter((m) => m.team === i).length < [...this.members.values()].filter((m) => m.team === best).length ? i : best, 0);
    const member = { id, session, name, team, color: TEAMS[team].color, ready: false };
    this.members.set(id, member);
    session.member = member;
    if (this.hostId === null) this.hostId = id;
    console.log(`${name} joined the lobby (${this.members.size} in lobby)`);
    this.broadcastLobby();
  }

  updateMember(member, msg) {
    if ('name' in msg) {
      const name = cleanName(msg.name);
      if (!name) sendTo(member.session.socket, { type: S2C.ERROR, message: 'Name can\'t be empty.' });
      else if (this.nameTaken(name, member)) sendTo(member.session.socket, { type: S2C.ERROR, message: `"${name}" is taken.` });
      else member.name = name;
    }
    if (Number.isInteger(msg.team) && msg.team >= 0 && msg.team < TEAMS.length && msg.team !== member.team) {
      if ([...this.members.values()].filter((m) => m.team === msg.team).length < 4) {
        member.team = msg.team;
        member.color = TEAMS[msg.team].color;
        for (const m of this.members.values()) m.ready = false;
      } else sendTo(member.session.socket, { type: S2C.ERROR, message: 'That team is full.' });
    }
    if (typeof msg.ready === 'boolean') member.ready = msg.ready;
    if (member.id === this.hostId && Object.hasOwn(WORLD_SIZES, msg.worldSize)) this.worldSize = msg.worldSize;
    if (member.id === this.hostId && isCoreChoice(msg.core)) this.coreChoice = msg.core;
    // Always sent, so a rejected name snaps back on the client.
    this.broadcastLobby();
  }

  broadcastLobby() {
    const players = [...this.members.values()].map(({ id, name, color, team, ready }) => ({ id, name, color, team, ready }));
    for (const m of this.members.values()) {
      sendTo(m.session.socket, { type: S2C.LOBBY, you: m.id, hostId: this.hostId, worldSize: this.worldSize, core: this.coreChoice, players,
        ...(m.id === this.hostId ? { saves: listSaves() } : {}) });
    }
  }

  startMatch(member, msg) {
    if (this.phase !== PHASE.LOBBY || member.id !== this.hostId) return;
    if (![...this.members.values()].every((m) => m.ready)) {
      sendTo(member.session.socket, { type: S2C.ERROR, message: 'Not everyone is ready.' });
      return;
    }
    // Continuing a saved match: its seed, size and teams regenerate the same
    // terrain, then the save's changes go on top (server/save.js).
    const save = msg.save ? readSave(msg.save) : null;
    if (msg.save && !save) {
      sendTo(member.session.socket, { type: S2C.ERROR, message: 'That save could not be read.' });
      return;
    }
    this.seed = save ? save.seed : parseSeed(typeof msg.seed === 'string' ? msg.seed.slice(0, MAX_SEED_LENGTH) : '');
    if (save) this.worldSize = save.worldSize;
    const core = save ? save.core : this.coreChoice;
    this.playerCount = save ? save.playerCount : this.members.size;
    const occupiedTeams = save ? save.occupiedTeams : [...new Set([...this.members.values()].map((m) => m.team))].sort();
    this.matchId = save?.matchId ?? `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-seed${this.seed}`;
    if (save) { this.tick = save.tick; this.nextId = Math.max(this.nextId, save.nextId); }
    this.teamCount = occupiedTeams.length;
    this.occupiedTeams = occupiedTeams;
    const started = performance.now();
    try {
      this.world = generateWorld(this.seed, occupiedTeams.length, this.worldSize, generationProgress(percent => {
        for (const m of this.members.values()) sendTo(m.session.socket, { type: S2C.GENERATION, percent });
      }), core);
      this.worldCore = this.world.core.kind;
      // Clients get the world from here (server/worldStream.js), packed now
      // while it is exactly what generation made.
      this.stream = new WorldStreamer(this.world);
    } catch (error) {
      console.error(`World generation failed for seed ${this.seed}:`, error);
      for (const m of this.members.values()) sendTo(m.session.socket,
        { type: S2C.ERROR, message: `World generation failed (seed ${this.seed}): ${error.message}` });
      this.broadcastLobby();
      return;
    }
    this.chunkLoading.configure(this.world);
    const containers = this.chunkLoading.entityMap((value, id) => {
      const [x, y, z] = id.split(',').map(Number); return { x, y, z };
    });
    for (const [id, container] of this.world.tileEntities) containers.set(id, container);
    this.world.tileEntities = containers;
    this.fortressTraps = new FortressTraps(this);
    this.turretController = new TurretController(this);
    this.water = new WaterSimulation(this.world, this.chunkLoading);
    this.lava = new LavaSimulation(this.world, this.chunkLoading);
    this.waterFreeze = new Map();
    this.monkeys = new MonkeyWorkers(this);
    this.merchants = new MerchantSystem(this);
    this.quests = new QuestBook(this);
    this.leafDecay = new LeafDecay(this.world, (x, y, z, id) => {
      if (id === BLOCK.LEAVES && Math.random() < TREE_SETTINGS.decaySaplingChance) this.dropAt(ITEM.TREE_SEED, x, y, z);
    }, this.chunkLoading);
    this.saplings = new SaplingGrowth(this.world, (x, y, z, top) =>
      [...this.players.values()].some((p) => !p.dead && p.state.x + playerBoxOf(p.state).halfW > x
        && p.state.x - playerBoxOf(p.state).halfW < x + 1
        && p.state.z + playerBoxOf(p.state).halfW > z
        && p.state.z - playerBoxOf(p.state).halfW < z + 1
        && p.state.y < top + 1 && p.state.y + playerBoxOf(p.state).height > y), null, this.chunkLoading);
    this.quarry = new QuarryRegrowth(this);
    this.fluids = new FluidSystem(this);
    this.explosives = new Explosives(this);
    this.spikes = new Spikes(this);
    this.fishing = new Fishing(this);
    this.farming = new Farming(this);
    this.signals = new SignalSystem(this);
    this.blueprints = new BlueprintSystem(this);
    this.world.onBlockChanged = (x, y, z, id, oldId) => {
      invalidateDragonSurface(this.world, x, z);
      this.blockChanges.set(`${x},${y},${z}`, { x, y, z, id });
      this.stream?.changed(x, y, z, id, oldId);
      const door = isDoor(id) ? doorState(id) : isDoor(oldId) ? doorState(oldId) : null;
      const team = door?.reinforced ? this.world.doorTeams.get(`${x},${door.upper ? y - 1 : y},${z}`) ?? null : undefined;
      this.pendingBlockChanges.set(`${x},${y},${z}`, { x, y, z, id,
        ...(team !== undefined ? { team } : {}) });
      // Bulk construction (Max goblin fortress) refreshes navigation once at the end.
      if (!this.garrison?.bulk) {
        this.garrison?.nav.changed(x, y, z);
        this.garrison?.work?.changed(x, y, z);
        this.garrison?.construction?.changed(x, y, z);
      }
      this.monkeys?.changed(x,y,z);
      this.signals?.changed(x, y, z, id, oldId);
      this.explosives?.changed(x, y, z, id);
      this.spikes?.changed(x, y, z, id);
      if (oldId === BLOCK.MERCHANT_DEPOT && id !== oldId) this.merchants?.depotRemoved(x, y, z);
      this.water.enqueueAround(x, y, z);
      this.lava.enqueueAround(x, y, z);
      const iceIsland=this.world.specialIslands?.ice;
      const fireIsland=this.world.specialIslands?.fire;
      const positionKey=`${x},${y},${z}`;
      if(id===BLOCK.WATER && fireIsland && Math.hypot(x-fireIsland.x,z-fireIsland.z)<=fireIsland.radius*(1+ELEMENTAL.edgeJitter)){
        this.world.setBlock(x,y,z,BLOCK.AIR);
        this.broadcast({type:S2C.STEAM_PUFF,x,y,z});
      }
      if(id===BLOCK.WATER && iceIsland && Math.hypot(x-iceIsland.x,z-iceIsland.z)<=iceIsland.radius*(1+ELEMENTAL.edgeJitter))
        this.waterFreeze.set(positionKey,this.tick+Math.round(ELEMENTAL.waterFreezeSeconds*TICK_RATE));
      else this.waterFreeze.delete(positionKey);
      this.leafDecay.changed(x, y, z, id, oldId);
      if (oldId === BLOCK.SAPLING && id !== BLOCK.SAPLING) this.saplings.removed(x, y, z);
      if (id === BLOCK.SAPLING && oldId !== BLOCK.SAPLING) this.saplings.planted(x, y, z, this.tick);
      if (isCrop(id) || isCrop(oldId)) this.farming.changed(x, y, z, id);
      if (id === BLOCK.QUARRY_STONE || oldId === BLOCK.QUARRY_STONE) this.quarry.changed(x, y, z, id);
      if (fluidKind(id) || fluidKind(oldId)) this.fluids.changed(x, y, z, id, oldId);
      if (turretType(oldId) && id !== oldId) this.turretController.remove(x, y, z);
      if(getBlockDef(oldId).tileEntity && getBlockDef(oldId).tileEntity!==getBlockDef(id).tileEntity)this.removeContainer(x,y,z);
      this.turretController.invalidate();
      if(isSupport(oldId)&&!isSupport(id)||isSolid(oldId)&&!isSolid(id)
        ||getBlockDef(oldId).hanging&&!getBlockDef(id).hanging)this.dropUnsupported(x,y,z);
    };
    for (const [key, table] of this.world.lootChests) {
      this.world.tileEntities.set(key, new Chest(table));
    }
    if (save) this.loadWorldChanges(save);
    this.stream.prepare(this.blockChanges.values());
    if (save) { this.merchants.load(save.merchants); this.quests.load(save.quests); this.teamProgress.load(save.teamProgress);
      this.explosives.load(save.explosives); this.spikes.load(save.spikes); this.signals.load(save.signals);
      this.blueprints.load(save.blueprints); }

    const teamFlags = new Map();
    if (save) this.loadPlayers(save, occupiedTeams, teamFlags);
    else [...this.members.values()].forEach((m) => {
      const keep = this.world.keeps[occupiedTeams.indexOf(m.team)];
      const player = new Player(m.id, m.session.socket, m.name, m.color, this.keepSpawn(keep), m.team);
      player.creative = m.session.creative && m.session.localHost;
      player.state.creative = player.creative;
      player.keep = keep;
      if (!teamFlags.has(m.team)) {
        const flag = new Flag(player.id, player.color, flagHome(keep), m.team);
        teamFlags.set(m.team, flag);
        this.flags.set(flag.id, flag);
      }
      player.flag = teamFlags.get(m.team);
      this.players.set(player.id, player);
      m.session.member = null;
      m.session.player = player;
    });
    this.members.clear();
    this.hostId = null;
    this.phase = PHASE.PLAYING;
    this.boss = this.world.dragonArena ? new DragonLord(this) : null;
    console.log(`Match started: seed ${this.seed}, ${this.playerCount} player(s), `
      + `${WORLD_SIZES[this.worldSize].label} world ${this.world.sizeX}x${this.world.sizeZ}x${this.world.sizeY}, `
      + `core ${coreById(this.worldCore)?.label ?? this.worldCore} `
      + `(generated in ${Math.round(performance.now() - started)} ms)`);
    if (save) this.loadEntities(save);
    else {
      this.spawnHerds();
      this.spawnDragons();
      this.spawnCrawlers();
      this.spawnNpcs();
      this.monkeys.spawn();
    }
    this.ancients = new AncientSystem(this);
    this.ancients.adopt();
    if (save) this.ancients.load(save.ancients);
    if (save?.eels) for (const e of save.eels) {
      const eel = new VoidEel(this.nextId++, this.eelBand(), { x: e.x, y: e.y, z: e.z });
      eel.hp = e.hp; this.mobs.set(eel.id, eel);
    } else this.spawnEels();
    this.garrison = new Garrison(this);
    if (save?.garrison) {
      this.garrison.totemDestroyed = save.garrison.totemDestroyed;
      for (const slot of this.garrison.slots.values()) if (slot.unique && save.garrison.lostUnique.includes(slot.role)) slot.ready = null;
      this.garrison.construction?.restore(save.garrison.construction);
      // Slots change with the areas just restored (outskirts sections are
      // regenerated on update); the goblins go back after that.
      this.garrison.update(this.tick);
      this.garrison.restoreUnits(save.garrison.units);
    }
    if (save?.boss?.status === 'dead' && this.boss) this.boss.status = 'dead';
    this.garrison.update(this.tick);
    for (const player of this.players.values()) if (player.connected) this.sendWelcome(player);
    for (const session of this.spectators) sendTo(session.socket, this.matchInfo());
    this.lastAutosave = this.tick;
  }

  // ---- Loading a save (server/save.js) ----

  // Block edits, containers, pipes, tanks and turrets. Blocks go in with the
  // change hook off (so nothing drops or breaks while they're replayed), then
  // the systems that track blocks are told about each one.
  loadWorldChanges(save) {
    const w = this.world, hook = w.onBlockChanged;
    w.onBlockChanged = null;
    for (const [x, y, z, id] of save.blocks) { w.setBlock(x, y, z, id); this.blockChanges.set(`${x},${y},${z}`, { x, y, z, id }); }
    w.onBlockChanged = hook;
    for (const [key, team] of save.doorTeams) w.doorTeams.set(key, team);
    // Containers: generated loot chests are replaced by their saved state;
    // ones whose block is gone are dropped.
    for (const key of [...w.tileEntities.keys()]) {
      const [x, y, z] = key.split(',').map(Number);
      if (!getBlockDef(w.getBlock(x, y, z)).tileEntity) w.tileEntities.delete(key);
    }
    for (const [key, data] of save.containers) {
      const [x, y, z] = key.split(',').map(Number);
      const container = data.kind === 'chest' ? new Chest() : createContainer(data.kind);
      if (!container) continue;
      Object.assign(container, data);
      container.migrate?.(data);
      container.dirty = true;
      w.tileEntities.set(key, container);
    }
    for (const [x, y, z, id] of save.blocks) {
      if (isCrop(id)) this.farming.changed(x, y, z, id);
      if (id === BLOCK.SAPLING) this.saplings.planted(x, y, z, this.tick);
      if (id === BLOCK.QUARRY_STONE) this.quarry.changed(x, y, z, id);
      if (fluidKind(id)) this.fluids.changed(x, y, z, id, BLOCK.AIR);
      if (signalInfo(id)) this.signals.changed(x, y, z, id, BLOCK.AIR);
      this.leafDecay.placed(x, y, z, id);
    }
    for (const [key, container] of w.tileEntities) {
      const [x, y, z] = key.split(',').map(Number);
      if (fluidKind(w.getBlock(x, y, z))) this.fluids.attach(x, y, z, container);
    }
    for (const [key, faces] of save.pipes) { const node = this.fluids.nodes.get(key); if (node) node.faces = faces; }
    this.fluids.rebuild();
    for (const t of save.tanks) {
      const node = this.fluids.nodes.get(t.members[0]);
      if (node?.tank) { node.tank.fluid = t.fluid; node.tank.amount = Math.min(t.amount, node.tank.capacity); }
    }
    for (const [x, y, z, id, team] of save.turrets) if (w.getBlock(x, y, z) === id) this.turretController.place(x, y, z, id, team);
  }

  // Saved players come back disconnected, to be reclaimed by name. Lobby
  // members with a saved name take theirs over now; others join their chosen
  // team if it's in this match, else watch the match-in-progress screen.
  loadPlayers(save, occupiedTeams, teamFlags) {
    const restore = (stack) => stack ? { item: stack.item, count: stack.count, ...(stack.mods ? { mods: stack.mods } : {}) } : null;
    const byTeam = new Map();
    for (const data of save.players) {
      const keep = this.world.keeps[occupiedTeams.indexOf(data.team)];
      const player = new Player(this.nextId++, null, data.name, data.color, this.keepSpawn(keep), data.team);
      player.keep = keep;
      player.eliminated = data.eliminated;
      if (!data.dead && !data.eliminated) {
        Object.assign(player.state, { x: data.x, y: data.y, z: data.z, yaw: data.yaw, pitch: data.pitch });
        player.hp = data.hp;
      }
      if (data.eliminated) player.dead = true;
      player.inventory.slots = data.inventory.slots.map(restore);
      player.inventory.armor = restore(data.inventory.armor);
      player.inventory.accessory = restore(data.inventory.accessory);
      if (isBait(data.inventory.bait)) player.inventory.bait = data.inventory.bait;
      loadSeen(player, data.questSeen);
      player.inventory.cursor = null;
      if (data.inventory.cursor) player.inventory.addStack(restore(data.inventory.cursor));
      this.players.set(player.id, player);
      if (!byTeam.has(data.team)) byTeam.set(data.team, player);
    }
    for (const data of save.flags) {
      const owner = byTeam.get(data.team);
      if (!owner) continue;
      const flag = new Flag(owner.id, owner.color, flagHome(owner.keep), data.team);
      if (data.state === FLAG_STATE.CAPTURED) flag.state = FLAG_STATE.CAPTURED;
      else if (data.state === FLAG_STATE.DROPPED) {
        flag.state = FLAG_STATE.DROPPED; flag.droppedTick = data.droppedTick;
        Object.assign(flag.body, { x: data.x, y: data.y, z: data.z });
      }
      // A carried flag is dropped where its carrier was saved.
      else if (data.state === FLAG_STATE.CARRIED) {
        const carrier = save.players.find(p => p.carrying === data.team);
        flag.state = FLAG_STATE.DROPPED; flag.droppedTick = this.tick;
        if (carrier) Object.assign(flag.body, { x: carrier.x, y: carrier.y, z: carrier.z });
      }
      teamFlags.set(data.team, flag);
      this.flags.set(flag.id, flag);
    }
    for (const player of this.players.values()) player.flag = teamFlags.get(player.team);
    for (const m of [...this.members.values()]) {
      let player = [...this.players.values()].find(p => !p.connected && sameName(p.name, m.name));
      if (!player && occupiedTeams.includes(m.team) && teamFlags.has(m.team)) {
        const keep = this.world.keeps[occupiedTeams.indexOf(m.team)];
        player = new Player(this.nextId++, null, m.name, m.color, this.keepSpawn(keep), m.team);
        player.keep = keep; player.flag = teamFlags.get(m.team);
        this.players.set(player.id, player);
      }
      m.session.member = null;
      if (!player) { this.spectate(m.session); continue; }
      player.attach(m.session.socket);
      player.creative = m.session.creative && m.session.localHost;
      player.state.creative = player.creative;
      m.session.player = player;
    }
  }

  loadEntities(save) {
    const restore = (stack) => stack ? { item: stack.item, count: stack.count, ...(stack.mods ? { mods: stack.mods } : {}) } : null;
    const herds = new Map();
    for (const c of save.cows) {
      if (!herds.has(c.herd)) herds.set(c.herd, new Herd(this.nextId++));
      const cow = new Cow(this.nextId++, herds.get(c.herd), c.x, c.y, c.z);
      cow.hp = c.hp; this.cows.set(cow.id, cow);
      // Saved ages and calves (older saves have neither: grown, born now).
      cow.born = this.tick - (Number(c.age) || 0);
      if (c.growIn > 0) cow.makeCalf(this.tick, Math.min(c.growIn, ticks(COW_BABY.growSeconds)));
    }
    // A loaded calf follows the nearest grown cow of its herd.
    for (const calf of this.cows.values()) if (calf.baby) {
      let best = null, bestD = Infinity;
      for (const c of calf.herd.cows) {
        const d = Math.hypot(c.state.x - calf.state.x, c.state.z - calf.state.z);
        if (!c.baby && d < bestD) { best = c; bestD = d; }
      }
      calf.mother = best;
    }
    // Older saves had a dragon on each team island; starter islands no longer
    // get one, so those are left out.
    const teamIsland = (h) => this.world.islands.some((i) => i.kind === 'team' && i.x === h.x && i.z === h.z);
    for (const d of save.dragons) {
      if (teamIsland(d.homeIsland)) continue;
      const dragon = new Dragon(this.nextId++, d.home.x, d.home.y, d.home.z, d.homeIsland, d.leashRadius - d.homeIsland.radius);
      Object.assign(dragon.state, { x: d.x, y: d.y, z: d.z }); dragon.hp = d.hp;
      this.dragons.set(dragon.id, dragon);
    }
    for (const c of save.crawlers) {
      const crawler = new Crawler(this.nextId++, c.home.x, c.home.y, c.home.z);
      Object.assign(crawler.state, { x: c.x, y: c.y, z: c.z }); crawler.hp = c.hp;
      this.mobs.set(crawler.id, crawler);
    }
    // NPCs at their saved places; ones that died stay dead.
    this.spawnNpcs();
    const taken = new Set();
    for (const npc of [...this.npcs.values()]) {
      const data = save.npcs.find(n => n.npc === npc.npc && n.team === npc.team && !taken.has(n));
      if (!data) { this.npcs.delete(npc.id); continue; }
      taken.add(data);
      Object.assign(npc.state, { x: data.x, y: data.y, z: data.z });
      npc.home = data.home; if (npc.hp !== null) npc.hp = data.hp;
    }
    for (const data of save.monkeys) {
      const m = new WorkMonkey(this.nextId++, this.monkeys, { x: data.x, y: data.y, z: data.z });
      m.name = data.name; m.team = data.team; m.hp = data.hp ?? m.hp;
      const config = this.monkeys.parseConfig(data.config);
      if (config) { m.config = config; m.revision = data.revision; }
      m.inventory.slots = data.slots.map(restore); m.gear = data.gear.map(restore);
      m.status = m.team === null ? 'Wild' : 'Ready';
      if (m.team === null && MONKEY_GAMES.includes(data.tameGame)) m.tameGame = data.tameGame;
      if (data.baby) { m.baby = true; m.growAt = this.tick + (data.growTicks ?? 0); m.status = 'Growing up'; }
      this.npcs.set(m.id, m);
    }
    for (const e of save.items) this.spawnItem(e.item, e.count, e.x, e.y, e.z, 0, 0, 0, 0, e.mods);
  }

  // ---- Joining a match in progress ----

  spectate(session) {
    session.spectating = true;
    this.spectators.add(session);
    sendTo(session.socket, this.matchInfo());
  }

  // Takes over the disconnected match player called `name`. Returns false if
  // there is no such player or they are still connected.
  reclaim(session, name) {
    if (!name) return false;
    const player = [...this.players.values()].find((p) => sameName(p.name, name));
    if (!player || player.connected) return false;
    this.spectators.delete(session);
    session.spectating = false;
    session.player = player;
    player.attach(session.socket);
    player.creative = session.localHost && player.creative;
    player.state.creative = player.creative;
    if (!player.creative) {player.state.flying = false;player.invisible=false;player.breakAny=false;player.infiniteItems=false;player.state.creativeSpeed=1;}
    session.creative = player.creative;
    console.log(`${player.name} reconnected`);
    this.sendWelcome(player);
    this.broadcastMatchInfo();
    return true;
  }

  matchInfo() {
    return {
      type: S2C.MATCH_IN_PROGRESS,
      players: [...this.players.values()].map((p) => ({ name: p.name, color: p.color, connected: p.connected })),
    };
  }

  broadcastMatchInfo() {
    const msg = this.matchInfo();
    for (const session of this.spectators) sendTo(session.socket, msg);
  }

  // ---- Match ----

  // Inside the keep, two blocks from the pedestal.
  keepSpawn(keep) {
    return { x: keep.cx + 2.5, y: keep.floorY + 1, z: keep.cz + 0.5 };
  }

  sendWelcome(player) {
    // The world first (metadata, light rays, far terrain); chunks follow on request.
    this.stream.sendWorld(player.socket);
    this.send(player, {
      type: S2C.WELCOME,
      id: player.id,
      color: player.color,
      seed: this.seed,
      playerCount: this.playerCount,
      teamCount: this.teamCount,
      worldSize: this.worldSize,
      core: this.worldCore,
      tick: this.tick,
      dayTime: this.dayTime(),
      dayFrozen: this.frozenClock !== null,
      creative: player.creative,
      immortal: player.immortal,
      flying: player.state.flying,
      invisible: !!player.invisible,
      breakAny: !!player.breakAny,
      infiniteItems: !!player.infiniteItems,
      speed: player.state.creativeSpeed,
      quarryStones: [...this.blockChanges.values()].filter((b) => b.id === BLOCK.QUARRY_STONE),
      doorTeams: [...this.world.doorTeams].map(([key, team]) => ({ key, team })),
      turrets: this.turretController.snapshot(),
      litFurnaces: [...this.world.tileEntities].filter(([, c]) => (c.kind === 'furnace' || c.kind === 'alloyFurnace') && c.burn > 0)
        .map(([key]) => {
          const [x, y, z] = key.split(',').map(Number);
          return { x, y, z };
        }),
      fluidNodes: this.fluids.snapshot(),
      litBoilers: [...this.world.tileEntities].filter(([, c]) => c.kind === 'boiler' && c.lit)
        .map(([key]) => { const [x,y,z]=key.split(',').map(Number);return {x,y,z}; }),
      players: [...this.players.values()].map((p) => ({ ...p.describe(), ...p.snapshot() })),
      entities: [...[...this.items.values(), ...this.arrows.values(), ...this.riftOrbs.values(), ...this.cows.values(), ...this.dragons.values(),
        ...this.mobs.values(), ...this.npcs.values()].map((e) => ({ ...e.describe(), loaded: this.chunkLoading.has(e.state.x, e.state.z) })),
        ...[...this.merchants.ships.values()].map((ship) => ship.describe()),
        ...[...this.explosives.grenades.values(), ...this.explosives.barrels.values()].map((g) => g.describe()),
        ...[...this.fishing.bobbers.values()].map((b) => b.describe())],
      merchants: this.merchants.message().merchants,
      quests: this.quests.state(player.team, player),
      inventory: player.inventory,
      teamObtained: [...this.teamProgress.of(player.team).obtained],
      flags: [...this.flags.values()].map((f) => ({ ...f.describe(), ...f.snapshot() })),
      portals: [...this.portals.values()].map(({ id, x, y, z, expiresTick }) => ({ id, x, y, z, expiresTick })),
      boss: this.boss?.snapshot() ?? null,
      winnerId: this.winnerId,
      winnerTeam: this.winnerId === null ? null : this.flags.get(this.winnerId)?.team,
      winnerMembers: this.winnerId === null ? [] : [...this.players.values()].filter((p) => p.team === this.flags.get(this.winnerId)?.team).map((p) => p.name),
    });
  }

  queueInput(player, msg) {
    if (!Number.isInteger(msg.seq) || msg.seq <= player.lastSeq) return;
    if (player.inputQueue.length >= MAX_QUEUED_INPUTS) return;
    player.inputQueue.push({
      seq: msg.seq,
      forward: Number(msg.forward) || 0,
      sprint: !!msg.sprint,
      strafe: Number(msg.strafe) || 0,
      jump: !!msg.jump,
      yaw: Number(msg.yaw) || 0,
      pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, Number(msg.pitch) || 0)),
      slot: Number.isInteger(msg.slot) && msg.slot >= 0 && msg.slot < HOTBAR_SIZE ? msg.slot : 0,
      breaking: parseBlockPos(this.world, msg.breaking),
      place: parsePlace(this.world, msg.place),
      spawnEgg: parseBlockPos(this.world, msg.spawnEgg),
      use: parsePlace(this.world, msg.use),
      drop: !!msg.drop,
      attack: !!msg.attack,
      crouch: !!msg.crouch,
      draw: !!msg.draw,
      eat: !!msg.eat,
      glide: !!msg.glide,
      rift: !!msg.rift,
      fire: !!msg.fire,
      hook: !!msg.hook,
      flyToggle: !!msg.flyToggle,
      scope: !!msg.scope,
      grenade: !!msg.grenade,
      fish: !!msg.fish,
      crate: !!msg.crate,
    });
  }

  portalDestination(keep, player) {
    const origin = keep.cx + 0.5;
    const centerZ = keep.cz + 0.5;
    for (let radius = KEEP_REACH + 2; radius <= KEEP_REACH + 10; radius++) {
      for (let step = 0; step < 24; step++) {
        const angle = step * Math.PI / 12;
        const x = Math.floor(origin + Math.cos(angle) * radius);
        const z = Math.floor(centerZ + Math.sin(angle) * radius);
        if (!this.world.inBounds(x, keep.floorY, z)) continue;
        const ground = this.world.getSurfaceY(x, z, isSolid);
        if (Math.abs(ground - keep.floorY) > 5) continue;
        if (keepAt(this.world, x, ground + 1, z)) continue;
        const state = { ...player.state, x: x + 0.5, y: ground + 1, z: z + 0.5, crouching: false };
        if (playerFitsAt(this.world, state, state.y)) return state;
      }
    }
    return null;
  }

  stepRift(player) {
    if (inDragonArena(this.world, player.state.x, player.state.z)) return;
    if (inAncientArena(this.world, player.state.x, player.state.z)) return;
    if (player.held() !== ITEM.RIFT_ORB) return;
    const state = player.state;
    const direction = lookDirection(state.yaw, state.pitch);
    const start = { x: state.x + direction.x * RIFT_ORB.launchForward,
      y: state.y + eyeHeight(state) - 0.2,
      z: state.z + direction.z * RIFT_ORB.launchForward };
    // The muzzle can be just inside a nearby wall even while the player's
    // eyes are clear. Launch from the eyes in that case.
    if (isSolid(this.world.getBlock(Math.floor(start.x), Math.floor(start.y), Math.floor(start.z)))) {
      start.x = state.x;
      start.y = state.y + eyeHeight(state);
      start.z = state.z;
    }
    player.useOne(player.selected);
    player.inventoryDirty = true;
    const orb = new RiftOrbProjectile(this.nextId++, player, start.x, start.y, start.z, direction);
    this.riftOrbs.set(orb.id, orb);
    this.broadcast({ type: S2C.ENTITY_SPAWN, entity: orb.describe() });
  }

  updateRiftOrbs() {
    const moving = [];
    for (const orb of this.riftOrbs.activeValues()) {
      const result = orb.step(this.world);
      this.riftOrbs.relocate(orb);
      if (!result) { moving.push(orb); continue; }
      this.riftOrbs.delete(orb.id);
      this.broadcast({ type: S2C.ENTITY_DESPAWN, id: orb.id });
      if (result.lost) continue;
      const { x, y, z } = result.hit;
      if (this.world.keeps.some((keep) => Math.abs(x - keep.cx) <= KEEP_REACH
        && Math.abs(z - keep.cz) <= KEEP_REACH)) {
        this.spawnItem(ITEM.RIFT_ORB, 1, orb.x, orb.y, orb.z,
          0, ITEM_POP_SPEED, 0, ITEM_PICKUP_DELAY);
        continue;
      }
      const ground = this.world.getSurfaceY(x, z, isSolid);
      const portalY = isSolid(this.world.getBlock(x, y, z))
        && !isSolid(this.world.getBlock(x, y + 1, z)) ? y + 1.9
          : ground >= this.world.voidY ? ground + 1.9 : orb.y;
      const portal = { id: this.nextId++, x: x + 0.5, y: portalY, z: z + 0.5,
        keep: orb.owner.keep, expiresTick: this.tick + ticks(RIFT_ORB.durationSeconds), inside: new Set() };
      if (Math.hypot(portal.x - orb.owner.state.x, portal.z - orb.owner.state.z) < 1.5
        && Math.abs(portal.y - orb.owner.state.y) < 2) {
        this.spawnItem(ITEM.RIFT_ORB, 1, orb.x, orb.y, orb.z,
          0, ITEM_POP_SPEED, 0, ITEM_PICKUP_DELAY);
        continue;
      }
    this.portals.set(portal.id, portal);
    this.broadcast({ type: S2C.PORTAL_SPAWN, portal: { id: portal.id, x: portal.x, y: portal.y,
      z: portal.z, expiresTick: portal.expiresTick } });
    }
    return moving;
  }

  updatePortals() {
    if (!FIRE_TEMPLE.portalGated) for (const player of this.players.values()) {
      if (player.dead || player.carrying || this.tick < (player.portalCooldownTick ?? 0)) continue;
      const s = player.state;
      const entering = this.world.fireTemple?.portal;
      const leaving = this.world.dragonArena?.portal;
      const target = inDragonArena(this.world, s.x, s.z) ? leaving : entering;
      if (!target || Math.abs(s.x - target.x) > target.width / 2
        || Math.abs(s.z - target.z) > 0.7 || s.y < target.y
        || s.y > target.y + target.height) continue;
      const destination = target === entering ? this.world.dragonArena?.spawn : this.world.fireTemple?.returnSpawn;
      if (!destination) continue;
      Object.assign(s, destination, { vx: 0, vy: 0, vz: 0, kx: 0, kz: 0,
        onGround: false, grapple: null, springCharge: 0, springBouncing: false });
      player.inArena = inDragonArena(this.world, s.x, s.z);
      player.fallTop = null;
      player.portalCooldownTick = this.tick + ticks(FIRE_TEMPLE.teleportCooldownSeconds);
    }
    for (const portal of this.portals.values()) {
      if (this.tick >= portal.expiresTick) {
        this.portals.delete(portal.id);
        this.broadcast({ type: S2C.PORTAL_DESPAWN, id: portal.id });
        continue;
      }
      for (const player of this.players.values()) {
        if (player.dead) continue;
        const state = player.state;
        const inside = Math.hypot(state.x - portal.x, state.z - portal.z) < 0.85
          && Math.abs(state.y + 0.9 - portal.y) < 1.3;
        if (!inside) { portal.inside.delete(player.id); continue; }
        if (portal.inside.has(player.id) || player.carrying || this.tick < (player.portalCooldownTick ?? 0)) continue;
        const destination = this.portalDestination(portal.keep, player);
        if (!destination) continue;
        Object.assign(state, destination, { vx: 0, vy: 0, vz: 0, kx: 0, kz: 0,
          onGround: false, springCharge: 0, springBouncing: false, grapple: null });
        player.fallTop = null;
        player.portalCooldownTick = this.tick + ticks(1);
        portal.inside.add(player.id);
      }
    }
  }

  // One tick of holding the break button. Progress only accumulates while the
  // same breakable block stays targeted and in reach; anything else resets it.
  stepBreaking(player, pos) {
    if ((inAncientArena(this.world, player.state.x, player.state.z) && !(player.creative && player.breakAny))
      || inDragonArena(this.world, player.state.x, player.state.z)
      || (pos && (inDragonArena(this.world, pos.x, pos.z)
        || inFireSanctum(this.world, pos.x, pos.y, pos.z)))) {
      player.breaking = null; return;
    }
    const id = pos && this.world.getBlock(pos.x, pos.y, pos.z);
    const tool = player.breakingStats();
    const breakable = player.creative && player.breakAny
      ? id !== BLOCK.AIR && !isLiquid(id) : canBreak(id, tool.strength);
    if (!pos || !breakable || !this.inReach(player, pos)) {
      player.breaking = null;
      return;
    }
    const b = player.breaking;
    if (b && b.x === pos.x && b.y === pos.y && b.z === pos.z) b.ticks++;
    else player.breaking = { ...pos, ticks: 1 };
    // Spike barricades hurt enemies who break them by hand.
    if (id === BLOCK.SPIKE_BARRICADE) {
      this.spikes.breaking(player, pos, player.breaking.ticks);
      if (player.dead) { player.breaking = null; return; }
    }
    if (player.breaking.ticks % BREAK_SWING_TICKS === 1) this.swing(player);
    if (player.breaking.ticks >= breakTicks(id, tool.speed)) {
      player.breaking = null;
      this.breakBlock(pos.x, pos.y, pos.z, getItemDef(player.held()).tool ?? null);
    }
  }

  // Removes a block and pops out its drop. A door goes as a pair (one drop);
  // ladders hanging on the block and a door standing on it fall off too.
  // tool: the breaking item's tool kind (see blockDrops), or null.
  // dropChance: how likely the block itself drops (explosions pass less than
  // 1); a container's contents always drop.
  breakBlock(x, y, z, tool = null, { dropChance = 1 } = {}) {
    const id = this.world.getBlock(x, y, z), drops = dropChance >= 1 || Math.random() < dropChance;
    if (isDoor(id)) {
      const state = doorState(id);
      const lower = state.upper ? y - 1 : y;
      if (state.reinforced) this.world.doorTeams.delete(`${x},${lower},${z}`);
      this.world.setBlock(x, lower, z, BLOCK.AIR);
      this.world.setBlock(x, lower + 1, z, BLOCK.AIR);
      if (drops) this.dropAt(state.reinforced ? ITEM.REINFORCED_DOOR : ITEM.DOOR, x, lower, z);
    } else {
      this.world.setBlock(x, y, z, BLOCK.AIR);
      if (drops) for (const stack of blockDrops(id, Math.random, tool)) this.dropAt(stack.item, x, y, z, stack.count);
    }
    FACING_DIRS.forEach(([dx, dz], facing) => {
      // A ladder on the west side of this block faces east, toward it.
      const n = this.world.getBlock(x - dx, y, z - dz);
      if (isLadder(n) && ladderFacing(n) === facing) this.breakBlock(x - dx, y, z - dz);
    });
    const above = this.world.getBlock(x, y + 1, z);
    if (above === BLOCK.SAPLING || isCrop(above)) this.breakBlock(x, y + 1, z);
    if (isDoor(above) && !doorState(above).upper) this.breakBlock(x, y + 1, z);
  }

  // Registry-defined attachments also fall after explosions and other writers.
  dropUnsupported(x,y,z) {
    const id=this.world.getBlock(x,y,z);
    for(const [dx,dy,dz]of NEIGHBOURS) {
      const bx=x+dx,by=y+dy,bz=z+dz,def=getBlockDef(this.world.getBlock(bx,by,bz)),support=def.support;
      const valid=def.hanging?isSolid(id)||getBlockDef(id).hanging:isSupport(id);
      if(!valid&&support&&dx+support[0]===0&&dy+support[1]===0&&dz+support[2]===0)this.breakBlock(bx,by,bz);
    }
  }

  dropAt(item, x, y, z, count = 1, mods = null) {
    const r = () => (Math.random() - 0.5) * 2;
    this.spawnItem(item, count, x + 0.5, y + 0.5 - ITEM_SIZE / 2, z + 0.5, r(), ITEM_POP_SPEED, r(), ITEM_PICKUP_DELAY, mods);
  }

  // All block writers (players, footprint restores and explosions) share cleanup.
  removeContainer(x,y,z) {
    const key=`${x},${y},${z}`,container=this.world.tileEntities.get(key);if(!container)return;
    container.populate?.(this.seed,x,y,z);
    if((container.kind==='furnace'||container.kind==='alloyFurnace') && container.burn>0)this.broadcast({type:S2C.FURNACE_LIT,x,y,z,lit:false});
    if(container.kind==='boiler'&&container.lit)this.broadcast({type:S2C.BOILER_LIT,x,y,z,lit:false});
    this.world.tileEntities.delete(key);
    for(const stack of container.takeAll())this.dropAt(stack.item,x,y,z,stack.count,stack.mods);
  }

  // True if any live player would overlap the block.
  playerIn(x, y, z) {
    for (const p of this.players.values()) {
      if (!p.dead && playerOverlapsBlock(p.state.x, p.state.y, p.state.z, x, y, z, playerBoxOf(p.state))) return true;
    }
    return false;
  }

  // True if anything with a body (a player, cow, monkey, mob) overlaps the block.
  entityIn(x, y, z) {
    if (this.playerIn(x, y, z)) return true;
    const at = { x: x + 0.5, z: z + 0.5 };
    for (const map of [this.cows, this.npcs, this.mobs]) for (const e of map.nearbyValues(at, 2)) {
      if (e.dead) continue;
      if (playerOverlapsBlock(e.state.x, e.state.y, e.state.z, x, y, z, playerBoxOf(e.state))) return true;
    }
    return false;
  }

  // Puts block `id` at x, y, z for `team` the way placing it by hand would
  // (Builder monkeys): its container, turret, spikes, drawbridge, signal and
  // reinforced door ownership. A door's lower half places both halves.
  // `dir`: a drawbridge's direction (FACING_DIRS index).
  placeBuilt(x, y, z, id, team, { dir = 0 } = {}) {
    const cells = [[x, y, z, id]];
    if (isDoor(id)) {
      const state = doorState(id);
      if (state.upper) return false;
      cells.push([x, y + 1, z, doorBlock(state.facing, state.open, true, state.reinforced)]);
      if (state.reinforced) this.world.doorTeams.set(`${x},${y},${z}`, team);
    }
    for (const [cx, cy, cz, cid] of cells) {
      this.world.setBlock(cx, cy, cz, cid);
      this.leafDecay?.placed(cx, cy, cz, cid);
      const container = createContainer(getBlockDef(cid).tileEntity);
      if (container) { this.world.tileEntities.set(`${cx},${cy},${cz}`, container); this.fluids.attach(cx, cy, cz, container); }
      this.signals.placed(cx, cy, cz, team);
    }
    if (turretType(id)) this.turretController.place(x, y, z, id, team);
    if (id === BLOCK.SPIKE_BARRICADE) this.spikes.placed(x, y, z, team);
    const tile = this.world.tileEntities.get(`${x},${y},${z}`);
    if (tile?.kind === 'drawbridge') { tile.team = team; tile.dir = dir; }
    if (tile?.kind === 'assembler' || tile?.kind === 'blueprintBench') tile.team = team;
    this.teamProgress.placed(team, id);
    return true;
  }

  // Right click on a door: open or close both halves. A door can't close on a player.
  stepUse(player, pos, crouch = false) {
    const id = this.world.getBlock(pos.x, pos.y, pos.z);
    // Levers, buttons, clocks and delay gates (server/signals.js).
    if (this.signals.usable(id)) {
      if (!this.inReach(player, pos)) return;
      const result = this.signals.use(pos.x, pos.y, pos.z);
      this.signals.notify(player, result);
      if (result) { this.swing(player); this.teamProgress.discover(player.team, 'signalUsed'); }
      return;
    }
    // A lighter lights whatever it is used on that can be lit (barrels).
    if (getItemDef(player.held()).tool === 'lighter') {
      if (getBlockDef(id).ignite && this.inReach(player, pos) && this.explosives.light(pos.x, pos.y, pos.z, player)) this.swing(player);
      return;
    }
    if (configurableFluidFaces(fluidKind(id)) && crouch
      && this.inReach(player,pos)) {
      const eye={x:player.state.x,y:player.state.y+eyeHeight(player.state),z:player.state.z};
      const look=lookDirection(player.state.yaw,player.state.pitch);
      const hit=raycastBlock(this.world,eye,look,REACH_DISTANCE,isTargetable);
      if(hit && hit.x===pos.x && hit.y===pos.y && hit.z===pos.z)
        this.fluids.cycle(pos.x,pos.y,pos.z,chosenPipeFace(this.world,pos.x,pos.y,pos.z,look,fluidKind));
      return;
    }
    if ((id === BLOCK.WATER || id === BLOCK.LAVA) && player.held() === ITEM.EMPTY_BUCKET && this.inReach(player, pos)) {
      this.world.setBlock(pos.x, pos.y, pos.z, BLOCK.AIR);
      player.useOne(player.selected);
      player.inventory.add(id === BLOCK.LAVA ? ITEM.LAVA_BUCKET : ITEM.WATER_BUCKET, 1);
      player.inventoryDirty = true;
      this.swing(player);
      return;
    }
    // A hoe tills grass or dirt with open space above into farmland.
    if (getItemDef(player.held()).tool === 'hoe' && (id === BLOCK.GRASS || id === BLOCK.DIRT) && this.inReach(player, pos)) {
      const above = this.world.getBlock(pos.x, pos.y + 1, pos.z);
      if (isSolid(above) || isLiquid(above)) return;
      if (getBlockDef(above).shape === 'plant') this.breakBlock(pos.x, pos.y + 1, pos.z, 'hoe');
      this.world.setBlock(pos.x, pos.y, pos.z, BLOCK.FARMLAND);
      this.swing(player);
      return;
    }
    // Right click a ripe crop: harvest it into your inventory and replant
    // (one of its seeds goes back in the ground).
    if (isMatureCrop(id) && this.inReach(player, pos)) {
      this.harvestCrop(pos.x, pos.y, pos.z, stack => {
        const left = player.inventory.addStack(stack);
        if (left) this.dropAt(stack.item, pos.x, pos.y, pos.z, left, stack.mods);
      });
      player.inventoryDirty = true;
      this.swing(player);
      return;
    }
    if (!isDoor(id) || !this.inReach(player, pos)) return;
    const { facing, open, upper } = doorState(id);
    const lower = upper ? pos.y - 1 : pos.y;
    const reinforced = doorState(id).reinforced;
    if (reinforced && this.world.doorTeams.get(`${pos.x},${lower},${pos.z}`) !== player.team) return;
    if (open && (this.playerIn(pos.x, lower, pos.z) || this.playerIn(pos.x, lower + 1, pos.z))) return;
    this.world.setBlock(pos.x, lower, pos.z, doorBlock(facing, !open, false, reinforced));
    this.world.setBlock(pos.x, lower + 1, pos.z, doorBlock(facing, !open, true, reinforced));
    this.swing(player);
  }

  // Harvests a ripe crop and replants it at its first stage, keeping one
  // seed back for that. give(stack) receives the rest.
  harvestCrop(x, y, z, give) {
    const id = this.world.getBlock(x, y, z), crop = cropAt(id);
    if (!crop || !isMatureCrop(id)) return false;
    for (const stack of blockDrops(id)) {
      if (stack.item === crop.crop.seed) stack.count--;
      if (stack.count > 0) give(stack);
    }
    this.world.setBlock(x, y, z, crop.crop.stages[0]);
    return true;
  }

  // Places the block in `slot` at `pos`: an in-reach air cell next to a block,
  // not overlapping any player.
  stepPlace(player, pos, slot) {
    if (inDragonArena(this.world, player.state.x, player.state.z)
      || (pos && inDragonArena(this.world, pos.x, pos.z))) return;
    if (inAncientArena(this.world, player.state.x, player.state.z)) return;
    const stack = player.inventory.get(slot);
    if (!pos || !stack || !this.inReach(player, pos)) return;
    const def = getItemDef(stack.item);
    if (def.block === null && def.places === null) return;
    if (turretType(this.world.getBlock(pos.x, pos.y - 1, pos.z))) return;
    if (!this.buildable(pos.x, pos.y, pos.z)) return;

    // What goes where: [x, y, z, block id] for each cell.
    let cells;
    let lift = false;
    let depotFacing = null;
    if (def.places === 'torch') {
      if (pos.ny !== 1 && (pos.ny !== 0 || Math.abs(pos.nx) + Math.abs(pos.nz) !== 1)) return;
      if (!isSupport(this.world.getBlock(pos.x - pos.nx, pos.y - pos.ny, pos.z - pos.nz))) return;
      cells = [[pos.x, pos.y, pos.z, pos.ny === 1 ? BLOCK.TORCH
        : facedBlock(BLOCK.TORCH, facingOf(-pos.nx, -pos.nz))]];
    } else if (getBlockDef(def.block).hanging) {
      const above=this.world.getBlock(pos.x,pos.y+1,pos.z);
      if(!isSolid(above)&&!getBlockDef(above).hanging)return;
      cells=[[pos.x,pos.y,pos.z,def.block]];
    } else if (def.places === 'sapling') {
      if (pos.ny !== 1 || this.world.getBlock(pos.x, pos.y, pos.z) !== BLOCK.AIR) return;
      const soil = this.world.getBlock(pos.x, pos.y - 1, pos.z);
      if (soil !== BLOCK.GRASS && soil !== BLOCK.DIRT) return;
      cells = [[pos.x, pos.y, pos.z, BLOCK.SAPLING]];
    } else if (def.places === 'crop') {
      if (pos.ny !== 1 || this.world.getBlock(pos.x, pos.y, pos.z) !== BLOCK.AIR) return;
      if (this.world.getBlock(pos.x, pos.y - 1, pos.z) !== BLOCK.FARMLAND) return;
      cells = [[pos.x, pos.y, pos.z, CROPS[def.crop].stages[0]]];
    } else if (def.places === 'ladder') {
      // Flat against the side of a full block: the targeted face must be a side.
      if (pos.ny !== 0 || (pos.nx === 0 && pos.nz === 0)) return;
      if (!isSupport(this.world.getBlock(pos.x - pos.nx, pos.y, pos.z - pos.nz))) return;
      cells = [[pos.x, pos.y, pos.z, ladderBlock(facingOf(-pos.nx, -pos.nz))]];
    } else if (def.places === 'rope') {
      // A column straight down from this cell, up to ROPE_LENGTH long, ending
      // above the first cell that can't be built in (a solid block, a keep's
      // no-build zone, the bottom of the world).
      cells = [];
      let x = pos.x, z = pos.z, y = pos.y;
      const selected = this.world.getBlock(pos.x - (pos.nx ?? 0), pos.y - (pos.ny ?? 0), pos.z - (pos.nz ?? 0));
      if (selected === BLOCK.ROPE) {
        x -= pos.nx ?? 0; z -= pos.nz ?? 0; y -= pos.ny ?? 0;
        while (this.world.getBlock(x, y - 1, z) === BLOCK.ROPE) y--;
        y--;
      }
      for (let length = 0; length < ROPE_LENGTH && this.buildable(x, y, z); length++, y--) {
        cells.push([x, y, z, BLOCK.ROPE]);
      }
      if (!cells.length) return;
    } else if (def.places === 'door' || def.places === 'reinforcedDoor') {
      // Two tall on a full block, facing the way the player looks.
      if (!this.buildable(pos.x, pos.y + 1, pos.z)) return;
      if (!isSupport(this.world.getBlock(pos.x, pos.y - 1, pos.z))) return;
      if (this.playerIn(pos.x, pos.y, pos.z) || this.playerIn(pos.x, pos.y + 1, pos.z)) return;
      const look = lookDirection(player.state.yaw, 0);
      const facing = Math.abs(look.x) > Math.abs(look.z) ? facingOf(Math.sign(look.x), 0) : facingOf(0, Math.sign(look.z));
      const reinforced = def.places === 'reinforcedDoor';
      cells = [[pos.x, pos.y, pos.z, doorBlock(facing, false, false, reinforced)],
        [pos.x, pos.y + 1, pos.z, doorBlock(facing, false, true, reinforced)]];
    } else if (['lever', 'button', 'plate'].includes(signalInfo(def.block)?.kind)) {
      // On the floor, or (levers and buttons) on the side of a block, like a torch.
      const kind = signalInfo(def.block).kind, wall = pos.ny === 0 && Math.abs(pos.nx) + Math.abs(pos.nz) === 1;
      if (pos.ny !== 1 && (kind === 'plate' || !wall)) return;
      if (!isSupport(this.world.getBlock(pos.x - pos.nx, pos.y - pos.ny, pos.z - pos.nz))) return;
      cells = [[pos.x, pos.y, pos.z, pos.ny === 1 ? def.block : def.block + 1 + facingOf(-pos.nx, -pos.nz)]];
    } else if (def.block === BLOCK.MERCHANT_DEPOT) {
      // One per team, on its own island's far edge with a clear dock
      // (server/merchants.js, shared/merchant.js).
      const site = this.merchants.canPlaceDepot(player, pos);
      if (!site.ok) { this.send(player, { type: S2C.NOTICE, text: site.reason, kind: 'danger' }); return; }
      if (this.playerIn(pos.x, pos.y, pos.z)) return;
      if (!NEIGHBOURS.some(([dx, dy, dz]) => isSolid(this.world.getBlock(pos.x + dx, pos.y + dy, pos.z + dz)))) return;
      cells = [[pos.x, pos.y, pos.z, BLOCK.MERCHANT_DEPOT]];
      depotFacing = site.facing;
    } else {
      if (turretType(def.block) && (this.world.getBlock(pos.x, pos.y + 1, pos.z) !== BLOCK.AIR
        || !this.buildable(pos.x, pos.y + 1, pos.z)
        || this.playerIn(pos.x, pos.y + 1, pos.z))) return;
      const attached = NEIGHBOURS.some(([dx, dy, dz]) => {
        const id = this.world.getBlock(pos.x + dx, pos.y + dy, pos.z + dz);
        return isTargetable(id) && !isLiquid(id);
      });
      if (!attached) return;
      // Nobody may be in the way, except that a player jumping up can place
      // the block under their own feet (towering) and is lifted on top of it.
      for (const p of this.players.values()) {
        if(p.dead)continue;
        const boxes=def.block===BLOCK.BRANCH?branchBoxes(this.world,pos.x,pos.y,pos.z):null;
        if(boxes ? !boxes.some(b=>playerOverlapsBlock(p.state.x,p.state.y,p.state.z,pos.x,pos.y,pos.z,playerBoxOf(p.state),b))
          : !playerOverlapsBlock(p.state.x,p.state.y,p.state.z,pos.x,pos.y,pos.z,playerBoxOf(p.state)))continue;
        if(def.block===BLOCK.BRANCH)return;
        if (p !== player || !this.canTower(p, pos)) return;
        lift = true;
      }
      // Furnaces and chests face the player who places them.
      const look = lookDirection(player.state.yaw, 0);
      const toward = Math.abs(look.x) > Math.abs(look.z) ? facingOf(-Math.sign(look.x), 0) : facingOf(0, -Math.sign(look.z));
      cells = [[pos.x, pos.y, pos.z, facedBlock(def.block, toward)]];
    }
    this.teamProgress.placed(player.team, stack.item);
    player.useOne(slot);
    if (stack.item === ITEM.WATER_BUCKET || stack.item === ITEM.LAVA_BUCKET) player.inventory.add(ITEM.EMPTY_BUCKET, 1);
    if (lift) {
      player.state.y = pos.y + 1;
      player.state.vy = Math.max(player.state.vy, 0);
    }
    if (def.places === 'reinforcedDoor') this.world.doorTeams.set(`${pos.x},${pos.y},${pos.z}`, player.team);
    for (const [x, y, z, id] of cells) {
      this.world.setBlock(x, y, z, id);
      this.leafDecay?.placed(x, y, z, id);
      const container = createContainer(getBlockDef(id).tileEntity);
      if (container) { this.world.tileEntities.set(`${x},${y},${z}`, container);this.fluids.attach(x,y,z,container); }
    }
    if (turretType(def.block)) this.turretController.place(pos.x, pos.y, pos.z, def.block, player.team);
    if (def.block === BLOCK.SPIKE_BARRICADE) this.spikes.placed(pos.x, pos.y, pos.z, player.team);
    for (const [x, y, z] of cells) this.signals.placed(x, y, z, player.team);
    if (def.block === BLOCK.STEAM_ASSEMBLER || def.block === BLOCK.BLUEPRINT_BENCH) {
      const tile = this.world.tileEntities.get(`${pos.x},${pos.y},${pos.z}`);
      if (tile) tile.team = player.team;
    }
    if (def.block === BLOCK.DRAWBRIDGE) {
      // Owned by the placer's team; it extends the way they were facing.
      const bridge = this.world.tileEntities.get(`${pos.x},${pos.y},${pos.z}`);
      if (bridge) {
        const look = lookDirection(player.state.yaw, 0);
        bridge.team = player.team;
        bridge.dir = Math.abs(look.x) > Math.abs(look.z) ? (look.x > 0 ? 1 : 3) : (look.z > 0 ? 2 : 0);
      }
    }
    if (depotFacing !== null) this.merchants.depotPlaced(player.team, pos, depotFacing);
    player.inventoryDirty = true;
    this.swing(player);
  }

  stepSpawnEgg(player, pos, slot) {
    if (inDragonArena(this.world, player.state.x, player.state.z)
      || (pos && inDragonArena(this.world, pos.x, pos.z))) return;
    const egg = eggForItem(player.inventory.get(slot)?.item);
    if (!egg || !pos || !this.inReach(player, pos) || !isSolid(this.world.getBlock(pos.x, pos.y, pos.z))) return;
    const x = pos.x + 0.5, y = pos.y + 1, z = pos.z + 0.5;
    const boxes = { cow: COW_BOX, dragon: DRAGON_BOX, crawler: CRAWLER_BOX, voidEel: EEL_BOX };
    const role = roleOf(egg.type);
    if ((GOBLINS[role] || egg.npc) && !player.creative) return;
    const box = boxes[egg.type] ?? NPC_DEFS[egg.npc]?.box ?? (GOBLINS[role] ? goblinBox(role) : null);
    if (!box || !playerFitsAt(this.world, { x, y, z, box }, y)) return;
    const island = this.world.islands?.length ? this.world.islands.reduce((best, candidate) =>
      Math.hypot(x - candidate.x, z - candidate.z) < Math.hypot(x - best.x, z - best.z) ? candidate : best)
      : { x, z, radius: 16, surfaceY: y, kind: 'team' };
    let mob;
    switch (egg.type) {
      case 'npc':
        mob = egg.npc === NPC_KIND.WORK_MONKEY
          ? new WorkMonkey(this.nextId++, this.monkeys, { x, y, z })
          : new Npc(this.nextId++, { npc: egg.npc, x, y, z, yaw: 0 },
            egg.npc === NPC_KIND.WISE_MONKEY ? player.team : null, this.tick);
        this.npcs.set(mob.id, mob);
        // An Ancient Monkey from an egg is a full Ancient, seated where it
        // hatched: duels, kneeling, claiming, defense and raids.
        if (isAncient(egg.npc)) this.ancients?.add(mob);
        break;
      case 'cow': {
        mob = new Cow(this.nextId++, new Herd(this.nextId++), x, y, z);
        this.cows.set(mob.id, mob);
        break;
      }
      case 'dragon':
        mob = new Dragon(this.nextId++, x, y, z, { x, z, radius: island.radius },
          DRAGON_LEASH[island.kind] ?? DRAGON_LEASH.roost);
        this.dragons.set(mob.id, mob);
        break;
      case 'crawler':
        mob = new Crawler(this.nextId++, x, y, z);
        this.mobs.set(mob.id, mob);
        break;
      case 'voidEel': {
        const band = this.eelBand();
        mob = new VoidEel(this.nextId++, band, { x, y, z });
        this.mobs.set(mob.id, mob);
        break;
      }
      default:
        if (!GOBLINS[role]) return;
        mob = this.garrison.hatch(egg.type, x, y, z);
        if (!mob) return;
        this.mobs.set(mob.id, mob);
    }
    player.useOne(slot);
    player.inventoryDirty = true;
    this.broadcast({ type: S2C.ENTITY_SPAWN, entity: mob.describe() });
    this.swing(player);
  }

  // Air or water (placing into water replaces it), and outside every keep's no-build zone.
  buildable(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    return (id === BLOCK.AIR || isLiquid(id)) && this.world.inBounds(x, y, z) && !keepAt(this.world, x, y, z);
  }

  // In the air, feet at least TOWER_MIN_HEIGHT up the cell (and still in it),
  // with room to stand on top of it.
  canTower(player, pos) {
    const s = player.state;
    return !s.onGround && s.y >= pos.y + TOWER_MIN_HEIGHT && s.y < pos.y + 1 && playerFitsAt(this.world, s, pos.y + 1);
  }

  // Tells everyone else to play this player's arm swing.
  swing(player) {
    this.broadcast({ type: S2C.SWING, id: player.id }, player);
  }

  // ---- Inventory screen ----

  // A slot click in the inventory screen, or (container: true) in the open
  // container's slots. With shift, the stack moves across instead: between
  // the container and the inventory, or with none open, between the hotbar
  // and the main grid.
  inventoryClick(player, msg) {
    if (player.dead) return;
    const { slot, button } = msg;
    if ((button !== 'left' && button !== 'right') || !Number.isInteger(slot)) return;
    if (msg.outside) { this.throwCursor(player, button === 'right' ? 1 : Infinity); return; }
    const container = this.viewedContainer(player);
    const inv = player.inventory;
    if (msg.armor || msg.accessory) {
      const field = msg.accessory ? 'accessory' : 'armor';
      const equipmentSlots = [inv[field]];
      if (msg.shift) {
        if (!inv[field] || inv.addStack(inv[field]) !== 0) return;
        inv[field] = null;
      } else if (!clickSlot(equipmentSlots, 0, inv, button, {
        accepts: (item) => field === 'accessory' ? !!getItemDef(item).accessory : !!getItemDef(item).armorPoints,
      })) return;
      else inv[field] = equipmentSlots[0];
      player.inventoryDirty = true;
      return;
    }
    if (msg.container) {
      if (!container || slot < 0 || slot >= container.slots.length) return;
      let moved;
      if (msg.shift) {
        const stack = container.slots[slot];
        if (!stack) return;
        const left = inv.addStack(stack);
        moved = left < stack.count;
        stack.count = left;
        if (left === 0) container.slots[slot] = null;
      } else {
        moved = container.click(slot, button, inv);
      }
      if (moved) {
        container.dirty = true;
        player.inventoryDirty = true;
      }
      return;
    }
    if (slot < 0 || slot >= inv.slots.length) return;
    if (!msg.shift) {
      if (inv.click(slot, button)) player.inventoryDirty = true;
    } else if (container) {
      const stack = inv.slots[slot];
      if (stack && container.insert(stack)) {
        if (stack.count === 0) inv.slots[slot] = null;
        container.dirty = true;
        player.inventoryDirty = true;
      }
    } else if (getItemDef(inv.slots[slot]?.item).armorPoints && !inv.armor) {
      inv.armor = inv.slots[slot];
      inv.slots[slot] = null;
      player.inventoryDirty = true;
    } else if (getItemDef(inv.slots[slot]?.item).accessory && !inv.accessory) {
      inv.accessory = inv.slots[slot];
      inv.slots[slot] = null;
      player.inventoryDirty = true;
    } else if (inv.shiftMove(slot)) {
      player.inventoryDirty = true;
    }
  }

  // The Sort button: the main grid (hotbar, armor and accessory stay put), or
  // the open chest.
  sortInventory(player, msg) {
    if (player.dead) return;
    if (msg.container) {
      const container = this.viewedContainer(player);
      if (container?.kind !== 'chest' || !sortSlots(container.slots)) return;
      container.dirty = true;
    } else if (sortSlots(player.inventory.slots, HOTBAR_SIZE)) player.inventoryDirty = true;
  }

  // Right click on a chest or furnace: start sending its state to this player.
  openContainer(player, msg) {
    const pos = parseBlockPos(this.world, msg);
    if (player.dead || !pos || !this.inReach(player, pos)) return;
    const key = `${pos.x},${pos.y},${pos.z}`;
    const container = this.world.tileEntities.get(key);
    if (!container) return;
    container.populate?.(this.seed, pos.x, pos.y, pos.z);
    // A drawbridge or blueprint workbench only opens for the team that placed it.
    if (TEAM_LOCKED[container.kind] && container.team != null && container.team !== player.team) {
      this.send(player, { type: S2C.NOTICE, text: `This ${TEAM_LOCKED[container.kind]} belongs to another team.`, kind: 'danger' });
      return;
    }
    player.viewing = key;
    this.send(player, { type: S2C.CONTAINER, ...pos, ...container.view() });
  }

  // A control on the machine screen the player has open (a drawbridge's
  // extend/retract, length and direction). Replies with the machine's view.
  machineAction(player, msg) {
    if (msg.at && msg.action === 'job') { this.remoteJob(player, msg); return; }
    const container = this.viewedContainer(player);
    if (player.dead || !container?.command || typeof msg.action !== 'string') return;
    if (TEAM_LOCKED[container.kind] && container.team != null && container.team !== player.team) return;
    const [x, y, z] = player.viewing.split(',').map(Number);
    const node = this.fluids.nodes.get(player.viewing) ?? { x, y, z };
    const error = container.command(this, node, msg.action, msg.value, player);
    this.send(player, { type: S2C.CONTAINER, x, y, z, ...container.view(), ...(error ? { message: error } : {}) });
  }

  // Placing a workbench's build job from out in the world (the Build tab's
  // Place picks the corner block wherever the player walked to): the bench
  // at msg.at, if it is the player's team's and the player is near the
  // bench's job range. Answers with a notice (and the bench's view if open).
  remoteJob(player, msg) {
    const pos = parseBlockPos(this.world, msg.at);
    if (player.dead || !pos) return;
    const key = `${pos.x},${pos.y},${pos.z}`, bench = this.world.tileEntities.get(key);
    if (bench?.kind !== 'blueprintBench' || bench.team != null && bench.team !== player.team) return;
    const reach = BLUEPRINT.jobRange + BLUEPRINT.maxSize;
    if (Math.max(Math.abs(player.state.x - pos.x - 0.5), Math.abs(player.state.z - pos.z - 0.5)) > reach) return;
    const error = bench.command(this, pos, 'job', msg.value, player);
    this.send(player, { type: S2C.NOTICE, text: error ?? 'Blueprint placed: confirm it at the workbench (Build tab).', kind: error ? 'danger' : 'info' });
    if (player.viewing === key) this.send(player, { type: S2C.CONTAINER, ...pos, ...bench.view() });
  }

  // The container the player has open, if it still exists and is in reach.
  viewedContainer(player) {
    if (!player.viewing) return null;
    const container = this.world.tileEntities.get(player.viewing);
    const [x, y, z] = player.viewing.split(',').map(Number);
    return container && this.inReach(player, { x, y, z }) ? container : null;
  }

  // Furnaces smelt whether or not anyone is watching. Everyone with a container
  // open gets its new state when it changes (from ticking or anyone's click),
  // and is told to close if it's gone or out of reach.
  updateContainers() {
    for (const [key, container] of this.world.tileEntities.activeEntries()) {
      const isOven = container.kind === 'furnace' || container.kind === 'alloyFurnace';
      const wasLit = isOven && container.burn > 0;
      if (!['tank','boiler','crusher','drawbridge','assembler'].includes(container.kind) && container.tick?.()) container.dirty = true;
      if(container.pendingReturns?.length){
        const [x,y,z]=key.split(',').map(Number);
        for(const stack of container.pendingReturns)this.spawnItem(stack.item,stack.count,x+0.5,y+1,z+0.5,0,ITEM_POP_SPEED,0,ITEM_PICKUP_DELAY);
        container.pendingReturns.length=0;
      }
      if (isOven && (container.burn > 0) !== wasLit) {
        const [x, y, z] = key.split(',').map(Number);
        this.broadcast({ type: S2C.FURNACE_LIT, x, y, z, lit: container.burn > 0 });
      }
    }
    for (const player of this.players.values()) {
      if (!player.viewing) continue;
      const container = this.viewedContainer(player);
      if (!container) {
        player.viewing = null;
        this.send(player, { type: S2C.CONTAINER_CLOSE });
      } else if (container.dirty) {
        const [x, y, z] = player.viewing.split(',').map(Number);
        this.send(player, { type: S2C.CONTAINER, x, y, z, ...container.view() });
      }
    }
    // Builders' screens show their workbench's job.
    for (const [key, container] of this.world.tileEntities.activeEntries())
      if (container.dirty && container.kind === 'blueprintBench') this.monkeys.benchChanged?.(key);
    for (const container of this.world.tileEntities.activeValues()) container.dirty = false;
  }

  // Closing the screen (or leaving) puts the cursor stack back; what doesn't fit is dropped.
  stowCursor(player) {
    if (!player.inventory.cursor) return;
    const left = player.inventory.stowCursor();
    player.inventoryDirty = true;
    if (left) {
      const s = player.state;
      this.spawnItem(left.item, left.count, s.x, s.y + 1, s.z, 0, ITEM_POP_SPEED, 0, ITEM_THROW_PICKUP_DELAY, left.mods);
    }
  }

  // Workbench recipes need `at`: a workbench within reach.
  craft(player, msg) {
    const recipe = getRecipe(msg.recipe);
    if (player.dead || !recipe) return;
    if (recipe.creative && !player.creative) return;
    if (recipe.station === 'workbench') {
      const at = parseBlockPos(this.world, msg.at);
      if (!at || this.world.getBlock(at.x, at.y, at.z) !== BLOCK.WORKBENCH || !this.inReach(player, at)) return;
    }
    const count = recipe.creative && msg.shift === true ? getItemDef(recipe.output).maxStack : recipe.count;
    if (!player.inventory.craft({ ...recipe, count })) return;
    player.inventoryDirty = true;
    if (!recipe.creative) this.teamProgress.crafted(player.team, recipe.output);
  }

  // The Reroll button at an anvil the player has open: pays ANVIL_REROLL_COST
  // from the inventory and gives the item in the anvil a fresh roll of
  // modifiers (1 or 2), replacing any it had.
  anvilReroll(player, msg) {
    const pos = parseBlockPos(this.world, msg);
    if (player.dead || !pos || player.viewing !== `${pos.x},${pos.y},${pos.z}`) return;
    const anvil = this.viewedContainer(player);
    if (anvil?.kind !== 'anvil' || !anvil.slots[0] || !canHaveMods(anvil.slots[0].item)) return;
    if (!player.inventory.has(ANVIL_REROLL_COST)) return;
    for (const { item, count } of ANVIL_REROLL_COST) player.inventory.remove(item, count);
    anvil.reroll();
    anvil.dirty = true;
    if (isRod(anvil.slots[0]?.item)) this.teamProgress.event(player.team, 'rodReforged');
    player.inventoryDirty = true;
  }

  // Opens the loot crate in the player's hand (its def's `crate` names the
  // loot table): one crate used, its loot in their inventory (what doesn't
  // fit drops at their feet).
  stepCrate(player) {
    if (player.dead || this.tick < (player.nextCrateTick ?? 0)) return null;
    const def = getItemDef(player.held());
    if (!def.crate) return null;
    player.nextCrateTick = this.tick + Math.round(TICK_RATE * 0.25);
    if (player.useOne(player.selected) === null) return null;
    const loot = rollTable(def.crate, Math.random);
    for (const stack of loot) {
      const left = player.inventory.add(stack.item, stack.count, stack.mods ?? null);
      if (left > 0) this.spawnItem(stack.item, left, player.state.x, player.state.y + 1, player.state.z, 0, ITEM_POP_SPEED, 0, ITEM_PICKUP_DELAY, stack.mods ?? null);
    }
    player.inventoryDirty = true;
    this.teamProgress.event(player.team, 'crateOpened');
    this.send(player, { type: S2C.NOTICE, kind: 'win',
      text: `${def.name[0].toUpperCase()}${def.name.slice(1)}: ${loot.map((s) => `${s.count} ${getItemDef(s.item).name}`).join(', ')}` });
    this.swing(player);
    return loot;
  }

  // Throws one item from `slot` the way the player is looking (a modded item
  // keeps its modifiers).
  // A click outside the inventory panel: throws up to `count` of the cursor
  // stack the way the player looks (the whole stack for a left click).
  throwCursor(player, count) {
    const cursor = player.inventory.cursor;
    if (!cursor) return;
    const n = Math.min(count, cursor.count), s = player.state, dir = lookDirection(s.yaw, s.pitch), v = ITEM_THROW_SPEED;
    this.spawnItem(cursor.item, n, s.x, s.y + eyeHeight(s) - 0.3, s.z,
      dir.x * v, dir.y * v + 1.5, dir.z * v, ITEM_THROW_PICKUP_DELAY, cursor.mods ?? null);
    cursor.count -= n;
    if (cursor.count <= 0) player.inventory.cursor = null;
    player.inventoryDirty = true;
  }

  stepDrop(player, slot) {
    const mods = player.inventory.get(slot)?.mods ?? null;
    const item = player.inventory.takeOne(slot);
    if (item === null) return;
    player.inventoryDirty = true;
    const s = player.state;
    const dir = lookDirection(s.yaw, s.pitch);
    const v = ITEM_THROW_SPEED;
    this.spawnItem(item, 1, s.x, s.y + eyeHeight(s) - 0.3, s.z,
      dir.x * v, dir.y * v + 1.5, dir.z * v, ITEM_THROW_PICKUP_DELAY, mods);
  }

  spawnItem(item, count, x, y, z, vx, vy, vz, pickupDelay, mods = null) {
    const entity = new ItemEntity(this.nextId++, item, count, x, y, z, vx, vy, vz, pickupDelay, mods);
    this.items.set(entity.id, entity);
    this.broadcast({ type: S2C.ENTITY_SPAWN, entity: entity.describe() });
    return entity;
  }

  removeItem(entity) {
    this.items.delete(entity.id);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: entity.id });
  }

  // Simulates items and hands them to nearby players. Returns the items that
  // moved this tick, which are the only ones included in STATE.
  updateItems() {
    const moved = [];
    for (const entity of this.items.activeValues()) {
      if (!inDragonArena(this.world, entity.state.x, entity.state.z) && --entity.despawnTicks <= 0) {
        this.removeItem(entity);
        continue;
      }
      const s = entity.state;
      const { x, y, z } = s;
      stepItem(s, this.world);
      // Lava burns up items not tough enough for it (itemToughness).
      if (isLava(this.world.getBlock(Math.floor(s.x),Math.floor(s.y+ITEM_SIZE/2),Math.floor(s.z)))
        && itemToughness(entity.item) < HAZARD.lava) {
        this.removeItem(entity);
        continue;
      }
      this.items.relocate(entity);
      if (s.y < this.world.voidY) {
        this.removeItem(entity);
        continue;
      }
      if (s.x !== x || s.y !== y || s.z !== z || entity.forceSnapshot) moved.push(entity);
      entity.forceSnapshot = false;

      if (entity.pickupTicks > 0) {
        entity.pickupTicks--;
        continue;
      }
      for (const player of this.players.values()) {
        if (!player.connected || player.dead || !this.canPickUp(player, entity)) continue;
        const left = player.inventory.add(entity.item, entity.count, entity.mods);
        if (left === entity.count) continue;
        player.inventoryDirty = true;
        entity.count = left;
        if (left === 0) {
          this.removeItem(entity);
          break;
        }
      }
    }
    return moved;
  }

  // Within pickup radius of the player's body, measured from the item's center
  // to the nearest point on the line from the player's feet to head.
  canPickUp(player, entity) {
    const p = player.state, s = entity.state;
    const cy = s.y + ITEM_SIZE / 2;
    const nearestY = Math.max(p.y, Math.min(p.y + PLAYER_HEIGHT, cy));
    return Math.hypot(s.x - p.x, cy - nearestY, s.z - p.z) <= ITEM_PICKUP_RADIUS;
  }

  // ---- Bows ----

  // One tick of the bow: holding draw builds charge (not during the cooldown);
  // letting go after at least BOW_MIN_DRAW shoots, sooner cancels.
  // Draw times, and the shot's damage and speed, come from the bow's
  // modifiers (Player.rangedStats).
  stepBow(player, draw) {
    if (player.held() !== ITEM.BOW) {
      player.drawTicks = 0;
      return;
    }
    if (draw) {
      if (this.tick >= player.nextShotTick) player.drawTicks++;
      return;
    }
    const { minDrawTicks, fullDrawTicks } = player.rangedStats();
    if (player.drawTicks >= minDrawTicks) this.shoot(player, Math.min(1, player.drawTicks / fullDrawTicks));
    player.drawTicks = 0;
  }

  // An arrow from the eyes along the look direction. Speed and damage scale
  // linearly from the weakest shot (drawn BOW_MIN_DRAW) to a full draw.
  shoot(player, draw) {
    const ranged = player.rangedStats();
    const minDraw = ranged.minDrawTicks / ranged.fullDrawTicks;
    const t = Math.max(0, Math.min(1, (draw - minDraw) / (1 - minDraw)));
    const speed = (ARROW_SPEED[0] + (ARROW_SPEED[1] - ARROW_SPEED[0]) * t) * ranged.speedScale;
    const damage = Math.round(ARROW_DAMAGE[0] + (ARROW_DAMAGE[1] - ARROW_DAMAGE[0]) * t) + ranged.damageBonus;
    this.launchArrow(player, speed, damage, ARROW_GRAVITY, t);
    player.nextShotTick = this.tick + BOW_COOLDOWN_TICKS;
  }

  launchArrow(player, speed, damage, gravity, charge) {
    const s = player.state;
    const dir = lookDirection(s.yaw, s.pitch);
    const arrow = new Arrow(this.nextId++, player, s.x, s.y + eyeHeight(s), s.z, dir.x * speed, dir.y * speed, dir.z * speed, charge);
    arrow.damage = damage;
    arrow.gravity = gravity;
    this.arrows.set(arrow.id, arrow);
    this.broadcast({ type: S2C.ENTITY_SPAWN, entity: arrow.describe() });
  }

  // One tick of the crossbow: holding right click (load) for
  // CROSSBOW_LOAD_TICKS loads it, and it stays loaded until a click (fire)
  // shoots a bolt. Letting go early loses the progress, as does putting it
  // away. A right click that fires must be let go before loading again.
  stepCrossbow(player, load, fire) {
    if (player.held() !== ITEM.CROSSBOW) {
      player.loadTicks = 0;
      player.loaded = false;
      player.loadNeedsRelease = false;
      return;
    }
    const ranged = player.rangedStats();
    if (fire && player.loaded) {
      this.launchArrow(player, CROSSBOW_ARROW_SPEED * ranged.speedScale, CROSSBOW_ARROW_DAMAGE + ranged.damageBonus,
        CROSSBOW_ARROW_GRAVITY, 1);
      player.loaded = false;
      player.loadTicks = 0;
      player.loadNeedsRelease = load;
      return;
    }
    if (!load) {
      player.loadNeedsRelease = false;
      if (!player.loaded) player.loadTicks = 0;
      return;
    }
    if (player.loaded || player.loadNeedsRelease) return;
    if (++player.loadTicks >= ranged.loadTicks) player.loaded = true;
  }

  // Moves every arrow. Returns the ones that moved (for STATE): flying, or
  // just stuck.
  updateArrows() {
    const moved = [];
    if(!this.arrows.active.size)return moved;
    const players = [...this.players.values()], cows = [...this.cows.activeValues()], dragons = [...this.dragons.activeValues()],
      mobs = [...this.mobs.activeValues()], npcs = [...this.npcs.activeValues()];
    for (const arrow of this.arrows.activeValues()) {
      const flying = !arrow.stuckIn;
      const targets = !flying ? [] : arrow.shooter.trap
          ? [...players, ...cows, ...dragons, ...mobs].filter(t => !isGoblin(t))
          : arrow.shooter.goblin
          ? [...players, ...dragons, ...mobs.filter(m => !isGoblin(m) && (m instanceof Crawler || m instanceof VoidEel))]
          // Turrets and monkeys only hit what is hostile to their team.
          : arrow.shooter.turret || arrow.shooter.teamShooter
          ? teamArrowTargets(arrow.shooter.team, [players, dragons, mobs, npcs])
          : [...players.filter((p) => p.team !== arrow.shooter.team), ...cows, ...dragons, ...mobs, ...npcs,
            ...(this.boss?.status === 'active' ? [this.boss] : [])];
      const result = arrow.step(this.world, targets);
      this.arrows.relocate(arrow);
      if (flying && arrow.stuckIn) this.spikes.arrowHit(arrow);
      if (result === 'gone' || arrow.y < this.world.voidY) {
        this.removeArrow(arrow);
      } else if (result?.hit) {
        const target = result.hit, t = target.state;
        // A small push along the arrow's flight.
        if (target !== this.boss) {
          t.kx += result.dir.x * ARROW_KNOCKBACK;
          t.kz += result.dir.z * ARROW_KNOCKBACK;
          t.vy = Math.max(t.vy, ARROW_KNOCKBACK * 0.6);
          t.onGround = false;
        }
        this.hurt(target, arrow.damage * (result.damageScale ?? 1), arrow.shooter,
          DEATH_CAUSE.PLAYER);
        if (arrow.poison && !target.dead) this.fortressTraps.infect(target);
        this.removeArrow(arrow);
      } else if (flying) {
        moved.push(arrow);
      }
    }
    return moved;
  }


  removeArrow(arrow) {
    this.arrows.delete(arrow.id);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: arrow.id });
  }

  // ---- Cows ----

  // Herds on each island's open grass, sized by actual land area rather than
  // the mostly empty rectangular world bounds.
  spawnHerds() {
    const w = this.world;
    const rand = mulberry32(this.seed ^ 0x46c6b987);
    const grassy = (x, z, island) => {
      for (let y = Math.min(w.sizeY - 1, island.topY); y >= island.bottomY; y--) {
        const id = w.getBlock(x, y, z);
        if (!isSolid(id)) continue;
        return id === BLOCK.GRASS && canStand(w, x, y + 1, z, 2) ? y + 1 : null;
      }
      return null;
    };
    let herdId = 0;
    for (const island of w.islands) {
      const herds = island.kind === 'tiny'
        ? (island.radius >= 13 && rand() < 0.15 ? 1 : 0)
        : Math.max(1, Math.round(Math.PI * island.radius ** 2 / COW_HERD_AREA));
      for (let h = 0; h < herds; h++) {
        for (let tries = 0; tries < 60; tries++) {
          const angle = rand() * Math.PI * 2;
          const distance = Math.sqrt(rand()) * island.radius * 0.7;
          const cx = Math.floor(island.x + Math.cos(angle) * distance);
          const cz = Math.floor(island.z + Math.sin(angle) * distance);
          if (grassy(cx, cz, island) === null || w.keeps.some((k) => Math.hypot(cx - k.cx, cz - k.cz) < 20)
            || rand() > BIOME_SETTINGS[w.biomeAt(cx, cz)].cows / BIOME_SETTINGS.plains.cows) continue;
          const herd = new Herd(herdId++);
          const size = island.kind === 'tiny' ? 1
            : COW_HERD_SIZE[0] + Math.floor(rand() * (COW_HERD_SIZE[1] - COW_HERD_SIZE[0] + 1));
          for (let c = 0, attempts = 0; c < size && attempts < 30; attempts++) {
            const x = cx + Math.floor((rand() - 0.5) * 8), z = cz + Math.floor((rand() - 0.5) * 8);
            const y = grassy(x, z, island);
            if (y === null || [...herd.cows].some(c => Math.hypot(c.state.x - x - 0.5,
              c.state.z - z - 0.5) < COW_WIDTH + 0.1)) continue;
            const cow = new Cow(this.nextId++, herd, x + 0.5, y, z + 0.5);
            this.cows.set(cow.id, cow);
            c++;
          }
          break;
        }
      }
    }
  }

  // Moves every cow; returns the ones that moved (for STATE).
  updateCows() {
    const moved = [];
    // Players holding wheat, who tempt cows to follow them.
    const tempting = [...this.players.values()].filter((p) => !p.dead && p.connected && p.held() === ITEM.WHEAT);
    for (const cow of this.cows.activeValues()) {
      const s = cow.state;
      const before = `${s.x},${s.y},${s.z},${s.yaw}`;
      let tempter = null, best = COW_TEMPT_RANGE;
      for (const p of tempting) {
        const d = Math.hypot(p.state.x - s.x, p.state.z - s.z);
        if (d <= best && Math.abs(p.state.y - s.y) <= COW_TEMPT_HEIGHT) { tempter = p; best = d; }
      }
      cow.tempter = tempter;
      cow.step(this.world, this.tick);
      steerGround(cow, this.world);
      this.cows.relocate(cow);
      const inLove = (cow.loveUntil ?? 0) > this.tick, loveChanged = inLove !== !!cow.inLove || cow.grow(this.tick);
      cow.inLove = inLove;
      if (s.y < this.world.voidY) this.removeCow(cow);
      else if (loveChanged || `${s.x},${s.y},${s.z},${s.yaw}` !== before) moved.push(cow);
    }
    this.breedCows();
    return moved;
  }

  // Wheat in hand, right click a cow (sent as `talk`): it's in love for a
  // while. Two cows in love near each other have a calf.
  // A calf fed wheat grows up sooner (COW_BABY.feedSpeedup of its time left).
  feedCow(player, cow) {
    if (player.held() !== ITEM.WHEAT || !this.canFeedCow(cow)) return;
    const s = player.state, c = cow.state;
    if (Math.hypot(s.x - c.x, s.y - c.y, s.z - c.z) > NPC.talkReach + 1) return;
    player.useOne(player.selected);
    player.inventoryDirty = true;
    this.wheatCow(cow);
    this.swing(player);
  }
  // Whether wheat would do anything for this cow now.
  canFeedCow(cow) {
    if (cow.dead) return false;
    return cow.baby || this.tick >= (cow.breedReadyTick ?? 0) && (cow.loveUntil ?? 0) <= this.tick;
  }
  // One wheat eaten (by hand or from a Rancher monkey).
  wheatCow(cow) {
    if (cow.baby) cow.growAt -= Math.floor((cow.growAt - this.tick) * COW_BABY.feedSpeedup);
    else cow.loveUntil = this.tick + ticks(FARMING.loveTime);
  }

  breedCows() {
    if (this.tick % 10) return;
    const loving = [...this.cows.activeValues()].filter(c => (c.loveUntil ?? 0) > this.tick);
    for (let i = 0; i < loving.length; i++) for (let j = i + 1; j < loving.length; j++) {
      const a = loving[i], b = loving[j];
      if ((a.loveUntil ?? 0) <= this.tick || (b.loveUntil ?? 0) <= this.tick) continue;
      if (Math.hypot(a.state.x - b.state.x, a.state.y - b.state.y, a.state.z - b.state.z) > FARMING.breedRange) continue;
      a.loveUntil = b.loveUntil = 0;
      a.breedReadyTick = b.breedReadyTick = this.tick + ticks(FARMING.breedCooldown);
      const calf = new Cow(this.nextId++, a.herd, a.state.x, a.state.y, a.state.z);
      calf.born = this.tick;
      calf.makeCalf(this.tick, ticks(COW_BABY.growSeconds), a);
      this.cows.set(calf.id, calf);
      this.broadcast({ type: S2C.ENTITY_SPAWN, entity: calf.describe() });
    }
  }

  // A hurt cow's whole herd runs from the attacker. At 0 HP it drops leather and beef.
  // `collect(stack)`: where its drops go instead of the ground (Rancher monkeys).
  hurtCow(cow, amount, attacker, collect = null) {
    cow.hp = Math.max(0, cow.hp - amount);
    this.broadcast({ type: S2C.DAMAGE, id: cow.id, attackerId: attacker?.id ?? null, hp: cow.hp });
    cow.herd.panicUntil = this.tick + COW_PANIC_TICKS;
    cow.herd.threat = attacker ? { x: attacker.state.x, z: attacker.state.z } : { x: cow.state.x, z: cow.state.z };
    // The herd reacts within a few ticks (spread out, so they don't all plan at once).
    for (const other of cow.herd.cows) other.repath = Math.min(other.repath, 1 + Math.floor(Math.random() * 4));
    if (cow.hp > 0) return;
    const s = cow.state;
    const roll = ([lo, hi]) => lo + Math.floor(Math.random() * (hi - lo + 1));
    // Calves drop nothing.
    for (const [item, count] of cow.baby ? [] : [[ITEM.LEATHER, roll(COW_DROPS.leather)], [ITEM.BEEF, roll(COW_DROPS.beef)]]) {
      if (count > 0 && collect) collect({ item, count });
      else if (count > 0) this.spawnItem(item, count, s.x, s.y + 0.5, s.z, (Math.random() - 0.5) * 2, ITEM_POP_SPEED, (Math.random() - 0.5) * 2, ITEM_PICKUP_DELAY);
    }
    this.removeCow(cow);
  }

  removeCow(cow) {
    cow.dead = true;
    cow.herd.cows.delete(cow);
    this.cows.delete(cow.id);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: cow.id });
  }

  // Dragons at match start, each leashed to its home island (DRAGON_LEASH):
  // centralDragons spread around the central island and one at each roost's
  // nest. Team (starter) islands get none. All spawn above open grass; none
  // respawn.
  spawnDragons() {
    const config = WORLD_SIZES[this.worldSize];
    const rand = mulberry32(this.seed ^ 0x8a7f219d);
    const add = (x, ground, z, island, leash) => {
      const dragon = new Dragon(this.nextId++, x + 0.5, Math.min(this.world.sizeY - 6, ground + 10), z + 0.5,
        { x: island.x, z: island.z, radius: island.radius }, leash);
      this.dragons.set(dragon.id, dragon);
    };
    const center = this.world.islands.find((island) => island.kind === 'center');
    const count = config.centralDragons;
    const rotation = rand() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      for (let tries = 0; tries < 60; tries++) {
        const angle = rotation + i * Math.PI * 2 / count + (rand() - 0.5) * 0.45;
        const distance = center.radius * (0.3 + rand() * 0.35);
        const x = Math.floor(center.x + Math.cos(angle) * distance);
        const z = Math.floor(center.z + Math.sin(angle) * distance);
        const ground = this.world.getSurfaceY(x, z, isSolid);
        if (ground < 0 || this.world.getBlock(x, ground, z) !== BLOCK.GRASS
          || this.world.keeps.some((keep) => Math.hypot(x - keep.cx, z - keep.cz) < 35)) continue;
        add(x, ground, z, center, DRAGON_LEASH.center);
        break;
      }
    }
    for (const roost of this.world.roosts) {
      add(roost.x, roost.y, roost.z, this.world.islands[roost.island], DRAGON_LEASH.roost);
    }
  }

  // Fire hits whoever is in the cone, except players in fire-immune armor.
  updateDragons() {
    const players = [...this.players.values()];
    for (const dragon of this.dragons.activeValues()) {
      for (const target of dragon.step(this.world, this.withProvoker(players, dragon), this.tick)) {
        if (!target.fireImmune?.()) this.hurt(target, DRAGON_FIRE_DAMAGE, dragon, DEATH_CAUSE.MOB);
      }
      // Swoops, bites and tail whips: physical, with knockback (armor
      // reduces them; fire immunity doesn't).
      // Soft blocks a pursuing dragon flew into (checked again: a block may
      // have changed since).
      for (const c of dragon.smash) if (dragonSmashable(this.world.getBlock(c.x, c.y, c.z))) this.breakBlock(c.x, c.y, c.z);
      for (const { player, damage, knockback, dir } of dragon.hits) {
        this.meleeHit(player, damage, dragon, knockback);
        // A swoop throws you along its dive, not just away from its body.
        const len = dir && Math.hypot(dir.x, dir.z);
        if (len > 0.1 && !player.dead) {
          player.state.kx = dir.x / len * KNOCKBACK_SPEED * knockback;
          player.state.kz = dir.z / len * KNOCKBACK_SPEED * knockback;
        }
      }
      this.dragons.relocate(dragon);
    }
    // Flight and fire are sent every tick so the flame starts and stops promptly.
    return [...this.dragons.activeValues()];
  }

  // ---- Crawlers and Void Eels ----

  // Crawlers at the spawn points world gen chose (dungeons, underside ruins, caverns).
  spawnCrawlers() {
    for (const { x, y, z } of this.world.mobSpawns.crawlers) {
      const crawler = new Crawler(this.nextId++, x + 0.5, y, z + 0.5);
      this.mobs.set(crawler.id, crawler);
    }
  }

  eelBand() {
    const lowest = Math.min(...this.world.islands.map((island) => island.bottomY));
    return { top: lowest - EEL_BAND.belowIsland, bottom: this.world.voidY + EEL_BAND.aboveVoid,
      outerBelowIsland: EEL_BAND.outerBelowIsland };
  }

  // They start lurking under random blocks of the play area (islands and
  // the gaps between them), never out by the elemental islands.
  spawnEels() {
    const count = WORLD_SIZES[this.worldSize].eels;
    const center = this.world.islands.find((island) => island.kind === 'center');
    const band = this.eelBand();
    for (let i = 0; i < count; i++) {
      const spot = underBlockSpot(this.world, band, 40)
        ?? { x: center.x, z: center.z, y: band.bottom + 4 + Math.random() * (band.top - band.bottom - 8) };
      const eel = new VoidEel(this.nextId++, band, spot);
      this.mobs.set(eel.id, eel);
    }
  }

  // Moves every Crawler and Eel and lands their bites. Crawlers go in STATE
  // on ticks they moved; eels every tick, as they never stop swimming.
  updateMobs() {
    const players = [...this.players.values()];
    const moved = [];
    for (const mob of this.mobs.activeValues()) {
      const s = mob.state;
      const before = `${s.x},${s.y},${s.z},${s.yaw}`;
      const time = this.dayTime();
      const targets = this.withProvoker(players, mob);
      const bitten = mob instanceof VoidEel
        ? mob.step(this.world, targets, this.tick, time >= 0.5 && time < 1)
        : mob.step(this.world, targets, this.tick);
      if (mob instanceof Crawler) steerGround(mob, this.world);
      this.mobs.relocate(mob);
      if (s.y < this.world.voidY) {
        this.removeMob(mob);
        continue;
      }
      if (bitten) {
        if (mob instanceof VoidEel && bitten.state.gliding) {
          bitten.state.gliding = false;
          bitten.state.glideBlockedTicks = ticks(EEL_GLIDE_BREAK);
        }
        if(mob.biteKnockback)this.swing(mob);
        this.meleeHit(bitten, mob.biteDamage ?? (mob instanceof Crawler ? CRAWLER_DAMAGE : EEL_DAMAGE), mob,
          mob.biteKnockback ?? 0.6);
      }
      if (`${s.x},${s.y},${s.z},${s.yaw}` !== before) moved.push(mob);
    }
    return moved;
  }

  removeMob(mob) {
    if (mob.dead) return;
    mob.dead = true;
    this.mobs.delete(mob.id);
    if (mob.goblin) this.garrison.removed(mob);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: mob.id });
  }

  // A mob bite: damage and a shove away from the mob (knockback: a scale on
  // KNOCKBACK_SPEED), and Thorns hurts it back.
  meleeHit(target, amount, mob, knockback = 0.6) {
    const t = target.state, s = mob.state;
    let dx = t.x - s.x, dz = t.z - s.z;
    const len = Math.hypot(dx, dz) || 1;
    t.kx = dx / len * KNOCKBACK_SPEED * knockback;
    t.kz = dz / len * KNOCKBACK_SPEED * knockback;
    t.vy = Math.max(t.vy, KNOCKBACK_UP * Math.min(1, knockback));
    t.onGround = false;
    // Goblins also fight hostile mobs, which take damage through hurt().
    if (!(target instanceof Player)) { this.hurt(target, amount, mob, DEATH_CAUSE.MOB); return; }
    this.damage(target, amount, mob, DEATH_CAUSE.MOB);
    const thorns = target.thorns?.() ?? 0;
    if (thorns > 0 && !target.dead) this.hurt(mob, thorns, target);
  }

  // A Crawler or Eel took damage. A player's hit provokes it; a dead Crawler drops Silk.
  hurtMob(mob, amount, attacker) {
    if (mob.dead) return;
    mob.hp = Math.max(0, mob.hp - amount);
    this.broadcast({ type: S2C.DAMAGE, id: mob.id, attackerId: attacker?.id ?? null, hp: mob.hp });
    if (this.provokes(attacker)) mob.provocation?.provoke(attacker, this.tick);
    if (mob.goblin) this.garrison.damaged(mob, attacker);
    if (mob.hp > 0) return;
    this.teamProgress.event(attacker?.team, mob.goblin ? 'kill:goblin' : mob instanceof Crawler ? 'kill:crawler' : 'kill:eel');
    if (mob instanceof Crawler) {
      const silk = CRAWLER_DROPS.silk[0] + Math.floor(Math.random() * (CRAWLER_DROPS.silk[1] - CRAWLER_DROPS.silk[0] + 1));
      if (silk > 0) this.spawnItem(ITEM.SILK, silk, mob.state.x, mob.state.y + 0.3, mob.state.z,
        (Math.random() - 0.5) * 2, ITEM_POP_SPEED, (Math.random() - 0.5) * 2, ITEM_PICKUP_DELAY);
    }
    if (mob instanceof VoidEel) {
      const count = EEL_DROPS[0] + Math.floor(Math.random() * (EEL_DROPS[1] - EEL_DROPS[0] + 1));
      this.spawnItem(ITEM.RIFT_ORB, count, mob.state.x, mob.state.y, mob.state.z,
        0, ITEM_POP_SPEED, 0, ITEM_PICKUP_DELAY);
    }
    this.removeMob(mob);
  }

  // Damage to anything a player can hit: a player, cow, dragon, Crawler or Eel.
  hurt(target, amount, attacker, cause = DEATH_CAUSE.PLAYER) {
    if (target === this.boss) this.boss.hurt(amount, attacker);
    else if (target instanceof Cow) this.hurtCow(target, amount, attacker);
    else if (target instanceof Dragon) this.hurtDragon(target, amount, attacker);
    else if (target instanceof Crawler || target instanceof VoidEel || target.goblin) this.hurtMob(target, amount, attacker);
    else if (target instanceof Npc) this.hurtNpc(target, amount, attacker);
    else this.damage(target, amount, attacker, cause);
  }

  // The players a mob may go for, plus an Ancient Monkey that provoked it (it
  // fights back against one the same way it does against a player).
  withProvoker(players, mob) {
    const t = mob.provocation?.target;
    if (!t?.ancient) return players;
    // A beaten (kneeling) Ancient is left alone.
    if (t.ancient.status !== 'claimed') { mob.provocation.target = null; return players; }
    return [...players, t];
  }
  // Damage from a player or a claimed Ancient Monkey makes a mob hunt them.
  provokes(attacker) { return attacker instanceof Player || !!attacker?.ancient; }

  // A player's hit provokes it. A dead dragon drops iron, leather and Dragon Scales.
  hurtDragon(dragon, amount, attacker) {
    if (dragon.dead) return;
    dragon.hp = Math.max(0, dragon.hp - amount);
    this.broadcast({ type: S2C.DAMAGE, id: dragon.id, attackerId: attacker?.id ?? null, hp: dragon.hp });
    if (this.provokes(attacker)) dragon.provocation.provoke(attacker, this.tick);
    if (attacker instanceof Player) {
      this.teamProgress.discover(attacker.team, 'encounter:dragon');
    }
    if (dragon.hp > 0) return;
    this.teamProgress.event(attacker?.team, 'kill:dragon');
    dragon.dead = true;
    this.dragons.delete(dragon.id);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: dragon.id });
    const roll = ([lo, hi]) => lo + Math.floor(Math.random() * (hi - lo + 1));
    for (const [item, count] of [[ITEM.IRON_INGOT, roll(DRAGON_DROPS.iron)], [ITEM.LEATHER, roll(DRAGON_DROPS.leather)],
      [ITEM.DRAGON_SCALE, roll(DRAGON_DROPS.scales)]]) {
      this.spawnItem(item, count, dragon.state.x, dragon.state.y, dragon.state.z,
        (Math.random() - 0.5) * 2, ITEM_POP_SPEED, (Math.random() - 0.5) * 2, ITEM_PICKUP_DELAY);
    }
  }

  // ---- NPCs ----

  // At the seats world gen chose: a Wise Monkey per team island, and the
  // Ancient Water and Lightning Monkeys.
  spawnNpcs() {
    for (const site of this.world.npcSites ?? []) {
      const team = site.team === undefined ? null : this.occupiedTeams[site.team] ?? null;
      const npc = new Npc(this.nextId++, site, team, this.tick);
      this.npcs.set(npc.id, npc);
      if (site.fallback) console.log(`${npc.name}: no gorge cave, so it sits in the gorge river`);
    }
    for (const kind of ['ancientWaterMonkey', 'ancientLightningMonkey', 'ancientFireMonkey', 'ancientIceMonkey']) {
      if (![...this.npcs.values()].some((npc) => npc.npc === kind)) console.log(`No site for ${kind} in this world`);
    }
  }

  // Their snapshots reach clients through entityInterest when they change.
  updateNpcs() {
    this.monkeys?.beginTick();
    const players = [...this.players.values()];
    for (const npc of this.npcs.activeValues()) {
      npc.step(this.world, players, this.tick);
      this.npcs.relocate(npc);
      // Fell into the void (a dug-out Wise Monkey).
      if (npc.def.gravity && npc.state.y < this.world.voidY && !npc.dead) {
        if (npc.damageable) this.hurtNpc(npc, Infinity, null);
        else { npc.dead = true; this.npcs.delete(npc.id); this.broadcast({ type: S2C.ENTITY_DESPAWN, id: npc.id }); }
      }
    }
  }

  // Damage to an NPC that can be hurt: working monkeys and Sky Merchants
  // (Wise and Ancient Monkeys can't be).
  hurtNpc(npc, amount, attacker) {
    // Ancient Monkeys (and ice illusions) take damage only in duels or once claimed.
    if (npc.ancient || npc.illusion) { this.ancients?.hurt(npc, amount, attacker); return; }
    if (npc.dead || !npc.damageable) return;
    if (npc instanceof WorkMonkey) {
      // A team's own players and monkeys can't hurt its monkeys; armor softens hits.
      if (attacker && npc.team !== null && attacker.team === npc.team) return;
      amount = amount * 10 / (10 + npc.armorPoints());
      // A guard turns on whoever hurt it (if they count as hostile).
      if (attacker?.state && attacker !== npc) npc.provoker = attacker;
    }
    // His own team can't hurt its Sky Merchant.
    if (npc instanceof SkyMerchant && attacker && attacker.team === npc.team) return;
    npc.hp = Math.max(0, npc.hp - amount);
    this.broadcast({ type: S2C.DAMAGE, id: npc.id, attackerId: attacker?.id ?? null, hp: npc.hp });
    if (npc.hp > 0) return;
    npc.dead = true;
    if (npc instanceof WorkMonkey) this.monkeys.died(npc);
    if (npc instanceof SkyMerchant) this.merchants.killed(npc, attacker);
    this.npcs.delete(npc.id);
    this.broadcast({ type: S2C.ENTITY_DESPAWN, id: npc.id });
    console.log(`${attacker?.name ?? 'Something'} killed the ${npc.name}`);
  }

  // Right click on an NPC in reach: it answers this player only.
  talk(player, id) {
    const cow = this.cows.get(id);
    if (cow) { if (!player.dead) this.feedCow(player, cow); return; }
    const npc = this.npcs.get(id);
    if (!npc || player.dead || (!(npc instanceof WorkMonkey) && this.tick < (player.nextTalkTick ?? 0))) return;
    const s = player.state, n = npc.state, box = npc.def.box;
    const eyeY = s.y + eyeHeight(s);
    const gap = Math.hypot(Math.max(0, Math.abs(s.x - n.x) - box.halfW), Math.max(0, n.y - eyeY, eyeY - (n.y + box.height)),
      Math.max(0, Math.abs(s.z - n.z) - box.halfW));
    if (gap > NPC.talkReach) return;
    player.nextTalkTick = this.tick + Math.round(NPC.talkCooldown * TICK_RATE);
    // Creative Taming Rod (does nothing outside creative): tames a wild monkey
    // or claims an Ancient for the player's team.
    if (player.held?.() === ITEM.TAMING_ROD && player.creative) {
      if (npc instanceof WorkMonkey) { this.monkeys.tameNow(player, npc); this.monkeys.open(player, npc); return; }
      if (npc.ancient) { this.ancients?.forceClaim(player, npc.ancient); return; }
    }
    if(npc instanceof WorkMonkey){this.monkeys.open(player,npc);return;}
    if (npc instanceof SkyMerchant) { this.merchants.talk(player, npc); return; }
    if (npc.illusion) return;
    // Meeting someone counts for the quest book (Wise and Ancient Monkeys).
    if (npc.team === undefined || npc.team === null || npc.team === player.team) this.teamProgress.event(player.team, `meet:${npc.npc}`);
    // Ancient Monkeys: a duel offer, claiming one that kneels, or its controls.
    if (npc.ancient && this.ancients?.talk(player, npc)) return;
    // A team's own Wise Monkey opens its quest book as well as speaking.
    if (npc.npc === NPC_KIND.WISE_MONKEY && npc.team === player.team) this.quests.open(player);
    const line = npcLine(npc, player);
    this.send(player, { type: S2C.SPEAK, id: npc.id, name: npc.name, voice: npc.def.voice, ...line });
  }

  // Places a team has been, for the quest book (once a second): the
  // central, fire and ice islands, the fire temple, the Dragon Lord's arena
  // (meeting him) and the glacier's hollow. Recorded whatever chapter
  // they belong to, so they count once it unlocks.
  noteDiscoveries() {
    const w = this.world;
    for (const p of this.players.values()) {
      if (!p.connected || p.dead || p.team === null || p.team === undefined) continue;
      const { x, y, z } = p.state, found = (key) => this.teamProgress.discover(p.team, key);
      for (const island of w.islands ?? []) {
        if (!['center', 'fire', 'ice'].includes(island.kind)) continue;
        if (Math.hypot(x - island.x, z - island.z) <= island.radius * 1.1) found(`visit:${island.kind}`);
      }
      const t = w.fireTemple?.bounds;
      if (t && x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1 && z >= t.z0 && z <= t.z1) found('discover:fireTemple');
      if (inFireSanctum(w, x, y, z)) found('discover:fireTemple');
      if (inDragonArena(w, x, z)) found('encounter:dragonLord');
      const g = w.specialIslands?.ice?.glacierCavity;
      if (g && Math.hypot(x - g.x, z - g.z) <= g.radius + 0.5 && Math.abs(y - g.y) <= g.height) found('discover:glacier');
    }
  }

  // ---- Combat ----

  // A punch: confirmed by casting from the attacker's eyes along this input's
  // look direction. The nearest live, connected player in reach and in front of
  // any block takes damage and knockback (scaled by the weapon, which may also
  // slow them with frost).
  stepAttack(player) {
    if (this.tick < player.nextAttackTick) return;
    const weapon = player.attackStats();
    player.nextAttackTick = this.tick + ticks(weapon.cooldown);
    this.swing(player);
    // Trapped in an Ancient's water bubble: the hit goes into the bubble.
    if (player.state.pinned && this.ancients?.trappedAttack(player, weapon.damage)) return;
    const s = player.state;
    const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
    const dir = lookDirection(s.yaw, s.pitch);
    if (this.boss?.status === 'active' && this.boss.reflectFireball(eye, dir, REACH_DISTANCE, player)) return;
    const block = raycastBlock(this.world, eye, dir, REACH_DISTANCE, blocksAttack);
    const targets = [...this.players.values(), ...this.cows.values(), ...this.dragons.values(), ...this.mobs.values(),
      ...this.npcs.values(), ...(this.boss?.status === 'active' ? [this.boss] : [])]
      .filter((p) => p !== player && (!(p instanceof Player) || p.team !== player.team) && !p.dead && p.connected);
    const hit = raycastPlayers(eye, dir, block ? block.t : REACH_DISTANCE, targets, (p) => playerBoxOf(p.state), HIT_TOLERANCE);
    if (!hit) return;

    const target = hit.player, t = target.state;
    // Away from the attacker; straight along the look direction if they overlap.
    if (target !== this.boss) {
      let dx = t.x - s.x, dz = t.z - s.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) { dx /= len; dz /= len; } else { dx = dir.x; dz = dir.z; }
      const push = KNOCKBACK_SPEED * (weapon.knockback ?? 1);
      t.kx = dx * push;
      t.kz = dz * push;
      t.vy = Math.max(t.vy, weapon.lift ?? KNOCKBACK_UP);
      t.onGround = false;
    }
    if (weapon.frost && (target instanceof Player || target instanceof Cow || target instanceof Crawler)) {
      t.slowTicks = ticks(FROST.seconds);
    }
    this.hurt(target, weapon.damage * (hit.damageScale ?? 1), player);
    // Vampiric: a chance to heal 1 HP on a hit. Thorns: the target's armor hurts back.
    if (weapon.heal && Math.random() < weapon.heal) player.hp = Math.min(player.maxHp(), player.hp + 1);
    const thorns = target instanceof Player ? target.thorns() : 0;
    if (thorns > 0) this.damage(player, thorns, target);
  }

  // attacker: the player who hit them, or null (fall damage). A death with no
  // attacker is credited to whoever hit them recently.
  damage(target, amount, attacker, cause = DEATH_CAUSE.PLAYER) {
    if (target.dead) return;
    if (target.immortal) return;
    if (attacker instanceof Dragon && target instanceof Player) this.teamProgress.discover(target.team, 'encounter:dragon');
    if (attacker && attacker.team === target.team) return;
    if (this.tick < target.invulnerableUntilTick) return;
    if (cause !== DEATH_CAUSE.FALL && cause !== DEATH_CAUSE.VOID
      && cause !== DEATH_CAUSE.LAVA && cause !== DEATH_CAUSE.MAGMA) {
      amount = amount * 10 / (10 + target.armorPoints());
    }
    // A dueling player can't die: dropping to 0 just loses the duel.
    if (target.duel && this.ancients?.duelDamage(target, amount)) return;
    const hp = Math.max(0, target.hp - amount);
    target.lastDamageTick = this.tick;
    if (attacker) target.lastAttacker = { id: attacker.id, tick: this.tick };
    const ember = accessoryDef(target.inventory.accessory?.item);
    if (hp === 0 && ember?.visual === 'ember' && cause !== DEATH_CAUSE.VOID) {
      target.inventory.accessory = null;
      target.state.accessory = null;
      target.inventoryDirty = true;
      target.hp = ember.rescueHp;
      target.invulnerableUntilTick = this.tick + ticks(ember.invulnerableSeconds);
      this.broadcast({ type: S2C.EMBER_BURST, id: target.id,
        x: target.state.x, y: target.state.y, z: target.state.z });
      this.broadcast({ type: S2C.DAMAGE, id: target.id, attackerId: attacker?.id ?? null, hp: target.hp });
      return;
    }
    target.hp = hp;
    this.broadcast({ type: S2C.DAMAGE, id: target.id, attackerId: attacker?.id ?? null, hp: target.hp });
    if (target.hp === 0) this.kill(target, attacker ?? this.recentAttacker(target), cause);
  }

  // The player who hit this one within KILL_CREDIT_TIME, or null.
  recentAttacker(player) {
    const a = player.lastAttacker;
    const attacker = a && (this.players.get(a.id) ?? this.dragons.get(a.id) ?? this.mobs.get(a.id));
    return (attacker && attacker.team !== player.team && this.tick - a.tick <= KILL_CREDIT_TICKS && attacker) || null;
  }

  // Fall damage: the highest point since last standing (or holding a ladder,
  // or swimming) against where they land. prevY is the height before this
  // tick's move, so a fall counts from the ledge, not a tick below it.
  trackFall(player, prevY) {
    const s = player.state;
    if (s.accessory === ITEM.SPRING_BOOTS || s.flying) { player.fallTop = null; return; }
    let crossedWater = false;
    if (s.y < prevY) {
      const halfW = playerBoxOf(s).halfW;
      for (let y = Math.floor(s.y); y <= Math.floor(prevY + 0.4) && !crossedWater; y++) {
        for (let z = Math.floor(s.z - halfW); z <= Math.floor(s.z + halfW) && !crossedWater; z++) {
          for (let x = Math.floor(s.x - halfW); x <= Math.floor(s.x + halfW); x++) {
            if (isWater(this.world.getBlock(x, y, z))) { crossedWater = true; break; }
          }
        }
      }
    }
    if (isOnLadder(s, this.world) || isInWater(s, this.world) || crossedWater || s.gliding) {
      player.fallTop = null;
    } else if (!s.onGround) {
      player.fallTop = Math.max(player.fallTop ?? prevY, prevY, s.y);
    } else if (player.fallTop !== null) {
      // Landing leaves the feet a hair above the block (the physics' collision
      // margin), so allow for that when counting whole blocks.
      const fall = player.fallTop - s.y + 0.01;
      player.fallTop = null;
      // Cushioned accessories soften it.
      const damage = Math.floor((fall - FALL_SAFE_DISTANCE) * player.fallDamageScale());
      if (damage > 0) this.damage(player, damage, null, DEATH_CAUSE.FALL);
    }
  }

  // Void deaths lose the inventory; other deaths drop it where the player died.
  // A flagless player's death eliminates them: no respawn, they spectate.
  kill(player, killer, cause) {
    player.dead = true;
    player.hp = 0;
    player.deathTick = this.tick;
    player.breaking = null;
    player.grab = null;
    player.viewing = null;
    player.drawTicks = 0;
    player.loadTicks = 0;
    player.loaded = false;
    player.eatTicks = 0;
    player.foodHealing.length = 0;
    if (player.carrying) this.dropFlag(player);
    player.eliminated = player.flag.state === FLAG_STATE.CAPTURED;
    const s = player.state;
    if (!player.creative && cause !== DEATH_CAUSE.VOID) {
      const r = () => (Math.random() - 0.5) * 4;
      for (const stack of player.inventory.takeAll()) {
        this.spawnItem(stack.item, stack.count, s.x, s.y + 0.5, s.z, r(), ITEM_POP_SPEED, r(), ITEM_PICKUP_DELAY, stack.mods);
      }
    }
    if (!player.creative) player.inventory.takeAll();
    player.inventoryDirty = true;
    console.log(killer ? `${killer.name} killed ${player.name} (${cause})` : `${player.name} died (${cause})`);
    if (killer && killer.team !== player.team) this.teamProgress.event(killer.team, 'kill:player');
    this.broadcast({
      type: S2C.DEATH, id: player.id, killerId: killer?.id ?? null, killerName: killer?.name ?? null, cause, eliminated: player.eliminated,
    });
    if (player.eliminated) this.checkWin();
  }

  checkWin() {
    if (this.winnerId !== null) return;
    // A captured flag removes respawns, but every member of that team gets
    // to fight until their next death. Count teams with surviving members.
    const activeTeams = new Set([...this.players.values()].filter((p) => !p.eliminated).map((p) => p.team));
    if (activeTeams.size !== 1) return;
    const winner = [...this.flags.values()].find((f) => f.team === [...activeTeams][0]);
    if (!winner) return;
    this.winnerId = winner.id;
    this.broadcast({ type: S2C.MATCH_END, winnerId: winner.id, winnerTeam: winner.team,
      members: [...this.players.values()].filter((p) => p.team === winner.team).map((p) => p.name) });
  }

  checkVoid(player) {
    if (player.state.y >= this.world.voidY) return;
    if (player.immortal) {
      const spawn = this.keepSpawn(player.keep);
      Object.assign(player.state, { ...spawn, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, grapple: null });
      player.inArena = false;
      player.fallTop = null;
      return;
    }
    this.kill(player, this.recentAttacker(player), DEATH_CAUSE.VOID);
  }

  respawn(player) {
    if (!player.dead || player.eliminated || this.tick < player.deathTick + RESPAWN_DELAY_TICKS) return;
    const { yaw, pitch } = player.state;
    const spawn = this.keepSpawn(player.keep);
    player.state = createPlayerState(spawn.x, spawn.y, spawn.z);
    player.inArena = false;
    Object.assign(player.state, { yaw, pitch });
    player.state.creative = player.creative;
    player.hp = player.maxHp();
    player.dead = false;
    player.lastAttacker = null;
    player.lastDamageTick = -Infinity;
    player.fallTop = null;
  }

  // 1 HP every REGEN_INTERVAL (on the game clock) once REGEN_DELAY has passed since the last hit.
  regen(player) {
    if (player.dead) return;
    const maximum = player.maxHp();
    const accessory = accessoryDef(player.inventory.accessory?.item);
    const delayTicks = ticks(accessory?.regenDelay ?? REGEN_DELAY);
    const intervalTicks = ticks(accessory?.regenInterval ?? REGEN_INTERVAL);
    for (const dose of player.foodHealing) {
      if (this.tick < dose.nextTick) continue;
      if (player.hp < maximum) player.hp = Math.min(maximum, player.hp + 1);
      dose.remaining--;
      dose.nextTick += dose.interval;
    }
    player.foodHealing = player.foodHealing.filter((dose) => dose.remaining > 0 && player.hp < maximum);
    if (player.hp >= maximum) return;
    const sinceDamage = this.tick - player.lastDamageTick;
    if (sinceDamage < delayTicks) return;
    if (Number.isFinite(sinceDamage)) {
      if ((sinceDamage - delayTicks) % intervalTicks === 0) player.hp++;
    } else if (this.tick % intervalTicks === 0) player.hp++;
  }

  stepEating(player, eat) {
    const held = player.held();
    const item = getItemDef(held);
    const food = item.food;
    // Any missing health lets you eat (the leftover heal is simply lost);
    // at full health nothing is eaten, so food is never wasted outright.
    if (!eat || !food || player.hp >= player.maxHp()) {
      player.eatTicks = 0;
      player.eatingItem = null;
      return;
    }
    if (player.eatingItem !== held) player.eatTicks = 0;
    player.eatingItem = held;
    if (item.instantHeal) {
      if (player.eatTicks === 0 && player.hp < player.maxHp()) {
        player.useOne(player.selected);
        player.inventoryDirty = true;
        player.hp = player.maxHp();
        player.foodHealing.length = 0;
      }
      player.eatTicks = 1;
      return;
    }
    if (++player.eatTicks < EAT_TICKS) return;
    player.eatTicks = 0;
    player.useOne(player.selected);
    player.inventoryDirty = true;
    const interval = Math.max(1, FOOD_HEAL_TIME * TICK_RATE / food);
    player.foodHealing.push({ remaining: food, nextTick: this.tick + interval, interval });
  }

  // ---- Flags ----

  // Feet within touching distance of a flag's base.
  onFlag(player, pos) {
    const s = player.state;
    return Math.hypot(pos.x - s.x, pos.z - s.z) <= FLAG_TOUCH_RADIUS && pos.y >= s.y - 0.5 && pos.y <= s.y + 1;
  }

  flagEvent(flag, kind, by) {
    this.broadcast({ type: S2C.FLAG_EVENT, flag: flag.id, kind, by: by?.id ?? null });
  }

  takeFlag(player, flag) {
    if(player.carrying || ![FLAG_STATE.HOME,FLAG_STATE.DROPPED].includes(flag.state))return false;
    flag.state = FLAG_STATE.CARRIED;
    flag.carrier = player;
    player.carrying = flag;
    player.state.carrying = true;
    player.grab = null;
    console.log(`${player.name} took team ${flag.team}'s flag`);
    this.flagEvent(flag, FLAG_EVENT.TAKEN, player);
    return true;
  }

  // Leaves the carried flag where the carrier is; it falls from there.
  dropFlag(player) {
    const flag = player.carrying;
    if(!flag)return;
    const { x, y, z } = player.state;
    player.carrying = null;
    player.state.carrying = false;
    flag.state = FLAG_STATE.DROPPED;
    flag.carrier = null;
    flag.body = { ...flag.body, x, y, z, vx: 0, vy: 0, vz: 0, onGround: false };
    flag.droppedTick = this.tick;
    this.flagEvent(flag, FLAG_EVENT.DROPPED, player);
  }

  returnFlag(flag, by = null) {
    if(flag.carrier?.carrying===flag){flag.carrier.carrying=null;flag.carrier.state.carrying=false;}
    flag.goHome();
    this.flagEvent(flag, FLAG_EVENT.RETURNED, by);
  }

  capture(player) {
    const flag = player.carrying;
    player.carrying = null;
    player.state.carrying = false;
    flag.state = FLAG_STATE.CAPTURED;
    flag.carrier = null;
    console.log(`${player.name} captured team ${flag.team}'s flag`);
    this.teamProgress.event(player.team, 'flagCaptured');
    this.flagEvent(flag, FLAG_EVENT.CAPTURED, player);
  }

  // Once per tick: dropped flags fall and time out, then each player on the
  // field can capture, return their own dropped flag, or keep grabbing an enemy flag.
  updateFlags() {
    for (const flag of this.flags.values()) {
      if (flag.state !== FLAG_STATE.DROPPED) continue;
      stepItem(flag.body, this.world);
      if (flag.body.y < this.world.voidY || this.tick - flag.droppedTick >= FLAG_RETURN_TICKS) this.returnFlag(flag);
    }

    for (const player of this.players.values()) {
      const accessory = player.inventory.accessory?.item ?? null;
      if (player.state.accessory !== accessory) {
        player.state.accessory = accessory;
        player.state.springCharge = 0;
        player.state.springBouncing = false;
      }
      player.hp = Math.min(player.hp, player.maxHp());
      if (player.dead || !player.connected) {
        player.grab = null;
        continue;
      }
      const own = player.flag;
      if (own.state === FLAG_STATE.DROPPED && this.onFlag(player, own.body)) this.returnFlag(own, player);
      // Capture on your own pedestal while your flag is home, or while you're
      // flagless (your flag already captured).
      if (player.carrying) {
        const canCapture = own.state === FLAG_STATE.HOME || own.state === FLAG_STATE.CAPTURED;
        // Capturing takes a hold on the pedestal, like taking.
        if (canCapture && this.onFlag(player, own.home)) {
          if (player.grab?.flag !== 'capture') player.grab = { flag: 'capture', ticks: 0, total: CAPTURE_TICKS };
          if (++player.grab.ticks >= CAPTURE_TICKS) { player.grab = null; this.capture(player); }
        } else player.grab = null;
        continue;
      }

      const target = [...this.flags.values()].find((f) => f.team !== player.team
        && (f.state === FLAG_STATE.HOME || f.state === FLAG_STATE.DROPPED) && this.onFlag(player, f.position));
      if (!target) {
        player.grab = null;
        continue;
      }
      if (player.grab?.flag !== target) player.grab = { flag: target, ticks: 0 };
      if (++player.grab.ticks >= GRAB_TICKS) this.takeFlag(player, target);
    }
  }

  applyElementalHazards(livingMobs) {
    const hazard = entity => {
      const s=entity.state;if(!s||entity.dead)return;
      if (entity instanceof Player && entity.inventory.accessory?.item === ITEM.DRAGON_CROWN) return;
      if(!(entity instanceof Player)&&![this.cows,this.dragons,this.mobs,this.npcs].some(map=>map.has(entity.id)))return;
      const x=Math.floor(s.x),y=Math.floor(s.y),z=Math.floor(s.z);
      const lava=isLava(this.world.getBlock(x,y,z))||isLava(this.world.getBlock(x,y+1,z));
      const magma=this.world.getBlock(x,y-1,z)===BLOCK.MAGMA && s.onGround && !s.crouching;
      if(!lava&&!magma)return;
      const scale=entity instanceof Player && entity.fireImmune() ? ELEMENTAL.dragonscaleLavaFactor : 1;
      if(magma&&entity instanceof Player&&entity.fireImmune())return;
      const amount=lava?ELEMENTAL.lavaDamagePerSecond*scale:ELEMENTAL.magmaDamagePerSecond;
      this.hurt(entity,amount,null,lava?DEATH_CAUSE.LAVA:DEATH_CAUSE.MAGMA);
    };
    for(const player of this.players.values())hazard(player);
    for(const mob of livingMobs)hazard(mob);
  }

  // Writes the match's save file (server/save.js); a failure is logged, never fatal.
  save() {
    this.lastAutosave = this.tick;
    if (this.phase !== PHASE.PLAYING) return null;
    try { return writeSave(this); } catch (error) { console.error('Saving failed:', error); return null; }
  }

  // Time of day, 0..1 (0 sunrise, 0.25 noon, 0.5 sunset, 0.75 midnight),
  // from the match clock. Clients keep it from `welcome` and the ticks in `state`.
  dayTime() {
    return (this.clock() % 1 + 1) % 1;
  }
  // The world clock in days since the match began (the whole part counts
  // days: merchant visits and stock). Everything that tells the time reads
  // this; creative "Freeze time" holds it (frozenClock).
  clock() {
    return this.frozenClock ?? DAY_START + this.dayOffset + this.tick / (DAY_LENGTH * TICK_RATE);
  }
  // Moves the clock to `value` (held there if frozen) and tells everyone.
  setClock(value) {
    if (this.frozenClock !== null) this.frozenClock = value;
    else this.dayOffset = value - DAY_START - this.tick / (DAY_LENGTH * TICK_RATE);
    this.broadcast({ type: S2C.DAY_TIME, dayTime: this.dayTime(), tick: this.tick, frozen: this.frozenClock !== null });
  }

  inReach(player, pos) {
    const s = player.state;
    const dist = Math.hypot(pos.x + 0.5 - s.x, pos.y + 0.5 - (s.y + eyeHeight(s)), pos.z + 0.5 - s.z);
    return dist <= REACH_DISTANCE + REACH_SLACK;
  }

  update() {
    if (this.phase !== PHASE.PLAYING) return;
    this.tick++;
    if (this.tick - (this.lastAutosave ?? 0) >= SAVES.autosaveMinutes * 60 * TICK_RATE) this.save();
    this.chunkLoading.update(this.players.values());
    this.water.tick(this.tick);
    this.lava.tick(this.tick);
    for(const [key,due] of this.waterFreeze)if(this.tick>=due){
      this.waterFreeze.delete(key);
      const [x,y,z]=key.split(',').map(Number);
      if(this.world.getBlock(x,y,z)===BLOCK.WATER)this.world.setBlock(x,y,z,BLOCK.ICE);
    }
    for (const player of this.players.values()) {
      // Each queued input runs one deterministic physics tick.
      const inputs = player.inputQueue.splice(0);
      for (const input of inputs) {
        player.lastSeq = input.seq;
        if (player.dead) continue;
        player.selected = input.slot;
        const accessory = player.inventory.accessory?.item ?? null;
        if (player.state.accessory !== accessory) {
          player.state.accessory = accessory;
          player.state.springCharge = 0;
          player.state.springBouncing = false;
        }
        player.state.moveScale = player.moveScale();
        player.state.creative = player.creative;
        // Drawing or loading (and its slowdown) only counts with a bow or
        // crossbow in hand, firing with a crossbow, and hooking with a
        // grappling hook (the physics also refuses it while carrying a flag
        // or cooling down).
        const held = player.held();
        if (input.draw && held !== ITEM.BOW && held !== ITEM.CROSSBOW) input.draw = false;
        if (input.fire && held !== ITEM.CROSSBOW) input.fire = false;
        if (input.hook && held !== ITEM.GRAPPLING_HOOK) input.hook = false;
        if (input.eat && !getItemDef(player.held()).food) input.eat = false;
        if (input.glide && player.held() !== ITEM.GLIDER) input.glide = false;
        // Looking through a spyglass: no attacking, breaking, placing or using.
        if (input.scope && held === ITEM.SPYGLASS) {
          input.attack = false; input.breaking = null; input.place = null; input.use = null; input.spawnEgg = null;
        }
        const prevY = player.state.y;
        const wasGrounded = player.state.onGround;
        stepPlayer(player.state, input, this.world);
        player.inArena = inDragonArena(this.world, player.state.x, player.state.z);
        this.checkVoid(player);
        if (!player.dead) this.trackFall(player, prevY);
        if (player.dead) continue;
        this.monkeys?.playerInput(player, input, wasGrounded);
        if (input.attack) this.stepAttack(player);
        this.stepBreaking(player, input.breaking);
        if (input.use) this.stepUse(player, input.use, input.crouch);
        else if (input.place) this.stepPlace(player, input.place, input.slot);
        if (input.spawnEgg) this.stepSpawnEgg(player, input.spawnEgg, input.slot);
        if (input.rift) this.stepRift(player);
        if (input.grenade && !input.scope) this.explosives.throwGrenade(player);
        if (input.fish && !input.scope) this.fishing.use(player);
        if (input.crate) this.stepCrate(player);
        if (input.drop) this.stepDrop(player, input.slot);
        this.stepBow(player, input.draw);
        this.stepCrossbow(player, input.draw, input.fire);
        this.stepEating(player, input.eat);
      }
      this.regen(player);
    }

    this.chunkLoading.update(this.players.values());
    this.stream.flush(this.tick, [...this.players.values()].map((p) => p.socket));
    this.leafDecay.tick();
    this.saplings.tick(this.tick);
    this.farming.tick(this.tick);
    this.quarry.tick(this.tick);
    this.signals.tick(this.tick);
    this.turretController.step(this.tick);
    this.fortressTraps.step();

    this.updateFlags();
    this.updatePortals();
    this.boss?.step();
    this.updateNpcs();
    this.ancients?.tick();
    this.merchants.update();
    if (this.tick % TICK_RATE === 0) { this.merchants.checkViewers(); this.noteDiscoveries(); this.quests.update(); }
    this.fluids.tick(this.tick);
    this.updateContainers();

    this.garrison.update(this.tick);
    const livingMobs = [...this.cows.activeValues(), ...this.dragons.activeValues(), ...this.mobs.activeValues(), ...this.npcs.activeValues()];
    assignMobSteering(livingMobs);
    const movedItems = [...this.updateItems(), ...this.updateArrows(), ...this.updateRiftOrbs(), ...this.updateCows(), ...this.updateDragons(),
      ...this.updateMobs()];
    this.explosives.update();
    this.spikes.update(this.tick);
    const movedBobbers = this.fishing.update();
    for (const mob of resolveMobOverlaps(this.world, livingMobs)) {
      for (const map of [this.cows, this.dragons, this.mobs, this.npcs]) if (map.has(mob.id)) map.relocate(mob);
      if (!movedItems.includes(mob)) movedItems.push(mob);
    }

    if(this.tick%TICK_RATE===0)this.applyElementalHazards(livingMobs);
    for (const player of this.players.values()) {
      if (!player.inventoryDirty) continue;
      player.inventoryDirty = false;
      const discovered = this.teamProgress.noteInventory(player);
      if (discovered.length) for (const teammate of this.players.values()) {
        if (teammate.team === player.team) this.send(teammate, { type: S2C.TEAM_OBTAINED, items: discovered });
      }
      this.send(player, { type: S2C.INVENTORY, ...player.inventory.toJSON() });
    }

    if (this.pendingBlockChanges.size) {
      this.broadcast({ type: S2C.BLOCK_CHANGES, changes: [...this.pendingBlockChanges.values()] });
      this.pendingBlockChanges.clear();
    }

    const players = [...this.players.values()].map((p) => p.snapshot(this.tick));
    const ordinary = movedItems.filter(e => this.items.has(e.id) || this.arrows.has(e.id) || this.riftOrbs.has(e.id))
      .map(e => e.snapshot());
    // Airships are few and seen from far away: every move goes to everyone.
    ordinary.push(...this.merchants.snapshots());
    // Grenades are few and short-lived: everyone gets them every tick.
    ordinary.push(...this.explosives.snapshots());
    // Bobbers are few: everyone gets each one that moved or got a bite.
    ordinary.push(...movedBobbers.map((b) => b.snapshot()));
    this.entityInterest.collect(this);
    const flags = [...this.flags.values()].map((f) => f.snapshot());
    const turrets = this.turretController.snapshot();
    for (const player of this.players.values()) {
      if (player.socket?.readyState !== 1) continue;
      const updates=[...players,...ordinary];this.entityInterest.forPlayer(this,player,updates);
      this.send(player,{type:S2C.STATE,tick:this.tick,entities:updates,flags,turrets});
    }
  }

  send(player, msg) {
    sendTo(player.socket, msg);
  }

  // A message in the middle of the screen for one team only (lookout
  // reports, a monkey growing up, the merchant arriving).
  teamNotice(team, text, kind = 'info') {
    for (const p of this.players.values()) if (p.team === team) this.send(p, { type: S2C.NOTICE, text, kind });
  }

  // To every connected match player, optionally skipping one.
  broadcast(msg, except = null) {
    if(msg.type===S2C.ENTITY_DESPAWN)for(const p of this.players.values())p.entityLast?.delete(msg.id);
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p !== except && p.socket?.readyState === 1) p.socket.send(data);
    }
  }
}
