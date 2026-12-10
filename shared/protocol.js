// WebSocket message type names. Every message is JSON: { type, ...fields }.
// PROTOCOL.md documents the fields of each; keep the two in sync.

// Client -> server
export const C2S = {
  HELLO: 'hello',
  LOBBY_UPDATE: 'lobbyUpdate',
  START_MATCH: 'startMatch',
  RECLAIM: 'reclaim',
  INPUT: 'input',
  RESPAWN: 'respawn',
  INVENTORY_CLICK: 'inventoryClick',
  INVENTORY_CLOSE: 'inventoryClose',
  CRAFT: 'craft',
  OPEN_CONTAINER: 'openContainer',
  ANVIL_REROLL: 'anvilReroll',
  CREATIVE_TOGGLE: 'creativeToggle',
  SAVE_GAME: 'saveGame', // {}: write the match's save file now

  CREATIVE_ACTION: 'creativeAction', // {action,value?}
  TALK: 'talk', // {id}: right click on an NPC
  MONKEY_ACTION: 'monkeyAction', // {id,action,...}: GUI games, configuration, inventory slots, close
  INVENTORY_SORT: 'inventorySort', // {container}: sort the main grid, or the open chest
  MERCHANT_ACTION: 'merchantAction', // {action,offer?,count?}: trade with your team's Sky Merchant
  QUEST_ACTION: 'questAction', // {action,quest?,chapter?}: claim a reward, request a depot, mark a chapter seen, close
  MACHINE_ACTION: 'machineAction', // {action,value?}: controls of the machine screen you have open (drawbridge)
  BLUEPRINT_TOP: 'blueprintTop', // {id}: ask for a blueprint's top-down picture
  FISHING_BAIT: 'fishingBait', // {item}: the bait your fishing rods use
  ANCIENT_ACTION: 'ancientAction', // {id,action,...}: accept a duel; a claimed Ancient's mode, points, block toggle, raid, close
  CHUNK_REQUEST: 'chunkRequest', // {columns:[cx,cz,...]}: send these chunk columns (binary COLUMNS frame)
};

// Binary server -> client frames (world streaming): the first byte is the
// kind. LOD carries a versioned material/run and thin-feature table.
export { FRAME, LOD_FORMAT } from './worldStream.js';

// Server -> client
export const S2C = {
  LOBBY: 'lobby',
  MATCH_IN_PROGRESS: 'matchInProgress',
  ERROR: 'error',
  GENERATION: 'generation', // { percent: 0..100 }, monotonically increasing
  CAPTURE_LOBBY: 'captureLobby', // Authorized local creative capture acknowledgement
  WELCOME: 'welcome', // includes the joining player's creative flight permission
  STATE: 'state', // player snapshots include flying and flightAllowed
  BLOCK_CHANGE: 'blockChange',
  BLOCK_CHANGES: 'blockChanges',
  ENTITY_SPAWN: 'entitySpawn',
  ENTITY_DESPAWN: 'entityDespawn',
  INVENTORY: 'inventory',
  TEAM_OBTAINED: 'teamObtained', // {items}: new ingredient ids seen by this player's team
  DAMAGE: 'damage',
  DEATH: 'death',
  FLAG_EVENT: 'flagEvent',
  MATCH_END: 'matchEnd',
  SWING: 'swing',
  CONTAINER: 'container',
  CONTAINER_CLOSE: 'containerClose',
  BLUEPRINT_TOP: 'blueprintTop', // {id,size,top}: a blueprint's top-down picture
  FURNACE_LIT: 'furnaceLit',
  BOILER_LIT: 'boilerLit',
  FLUID_STATE: 'fluidState',
  PORTAL_SPAWN: 'portalSpawn',
  PORTAL_DESPAWN: 'portalDespawn',
  BOSS_STATE: 'bossState', // {boss}: Dragon Lord HP, phase, telegraphs and fireballs
  BOSS_VICTORY: 'bossVictory', // {name}: global slayer announcement
  ANNOUNCE: 'announce', // {text}: world event for everyone (goblin construction milestones)
  EMBER_BURST: 'emberBurst',
  QUARRY_PUFF: 'quarryPuff',
  STEAM_PUFF: 'steamPuff',
  CREATIVE: 'creative', // {enabled,immortal,flying,flightAllowed,invisible,breakAny,infiniteItems,speed}
  DAY_TIME: 'dayTime',
  SPEAK: 'speak', // {id,name,voice,text,sound}: private NPC line with a subtitle
  MONKEY: 'monkey', // Private taming/configuration/inventory view; Simon uses world movement
  NOTICE: 'notice', // {text,kind}: private (or team-only) message in the middle of the screen
  MERCHANT: 'merchant', // {open,...}: the trade screen for your team's Sky Merchant
  MERCHANTS: 'merchants', // {merchants}: each team's depot and whether its merchant is docked
  QUESTS: 'quests', // {completed,claimed,depot,seen,...}: your team's quest book and what you've seen
  EXPLOSION: 'explosion', // {x,y,z,radius,kind}: a grenade or barrel went off
  DRAWBRIDGE_JOG: 'drawbridgeJog', // {x,y,z,dx,dz}: an obstructed drawbridge tried to move
  DRAWBRIDGE_SLIDE: 'drawbridgeSlide', // {from,to,laying,seconds}: a deck section sliding out or in
  ANCIENT: 'ancient', // {view,...}: private Ancient Monkey screens: duel offer, duel start/end, a claimed one's controls
  ANCIENT_FIGHT: 'ancientFight', // {fight}: a fighting Ancient's HP, phase, action, telegraphs, projectiles and effects
};

// Where a flag is, in FlagState.
export const FLAG_STATE = {
  HOME: 'home',
  CARRIED: 'carried',
  DROPPED: 'dropped',
  // Captured by another player; gone for good and its owner is flagless.
  CAPTURED: 'captured',
};

// FLAG_EVENT kinds.
export const FLAG_EVENT = {
  TAKEN: 'taken',
  DROPPED: 'dropped',
  RETURNED: 'returned',
  CAPTURED: 'captured',
};

// Why a player died, in DEATH messages.
export const DEATH_CAUSE = {
  PLAYER: 'player',
  VOID: 'void',
  FALL: 'fall',
  // A dragon, Crawler or Void Eel.
  MOB: 'mob',
  LAVA: 'lava',
  MAGMA: 'magma',
  EXPLOSION: 'explosion',
  SPIKES: 'spikes',
};

// Server phases.
export const PHASE = {
  LOBBY: 'lobby',
  PLAYING: 'playing',
};

export const MAX_NAME_LENGTH = 16;
export const TEAMS = [
  { name: 'Red', color: 0xd64a4a },
  { name: 'Blue', color: 0x4a78dc },
  { name: 'Green', color: 0x4bae67 },
  { name: 'Yellow', color: 0xe6c44a },
];

// Entity type names, used by the client to pick a renderer.
export const ENTITY_TYPE = {
  PLAYER: 'player',
  ITEM: 'item',
  ARROW: 'arrow',
  RIFT_ORB: 'riftOrb',
  COW: 'cow',
  DRAGON: 'dragon',
  CRAWLER: 'crawler',
  VOID_EEL: 'voidEel',
  // Wise, Ancient and working monkeys; `npc` names the kind in shared/npcs.js.
  NPC: 'npc',
  GOBLIN_WORKER: 'goblinWorker',
  GOBLIN_SOLDIER: 'goblinSoldier',
  GOBLIN_ARCHER: 'goblinArcher',
  GOBLIN_BRUTE: 'goblinBrute',
  GOBLIN_KING: 'goblinKing',
  GOBLIN_TOTEM: 'goblinTotem',
  // The Sky Merchant's airship (the merchant himself is an NPC).
  AIRSHIP: 'airship',
  GRENADE: 'grenade',
  // A lit explosive barrel: a moving entity until it goes off (like primed TNT).
  LIT_BARREL: 'litBarrel',
  BOBBER: 'bobber',
};

// Goblin worldgen plans remain server-side. Fortress poison shooters use the
// existing ARROW entitySpawn/state/entityDespawn and DAMAGE wire formats;
// sensors and poison timers add no protocol fields.

// Compact goblin snapshot animation state; later states reserved.
export const GOBLIN_STATE = { IDLE: 0, WALK: 1, CLIMB: 2, WORK: 3, FIGHT: 4, FLEE: 5 };
