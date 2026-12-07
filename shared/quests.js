// The Wise Monkey's quest book, as data: chapters and the quests placed on
// each chapter's graph. Design rules for chapters and quests are in
// CLAUDE.md / AGENTS.md ("Quest book design rules"); follow them when adding
// or changing anything here.
//
// The book is short on purpose: quests mark key technologies and findings,
// not every mechanic (tooltips and screens explain the rest). A quest is a
// sentence or two; only a genuinely complex system gets a few short
// paragraphs (`long: true`). Places and legendary things may be hinted at
// rather than spelled out.
//
// Chapters are stages of technological development or discovery, unnumbered
// and with no fixed order:
//   unlock: null                  open from the start
//   unlock: { goal }              opens for a team the first time its progress
//                                 meets the goal
//   unlock: { discovery: true, goal }
//                                 also opens on any goal or reveal of one of
//                                 its own quests (unlockGoal below)
// Any chapter also opens the moment one of its quests completes. A chapter
// stays open once opened. Locked chapters don't appear in the book at all,
// and nothing says how to open them.
//
// Quests: x, y are grid cells on the chapter's graph.
//   deps    prerequisites, all in the same chapter: only for a real
//           technological step.
//   goal    what completes it (below). A quest completes whenever its goal is
//           met, prerequisites or not; it is then done (and its reward
//           claimable) and opens the quests after it, while its unfinished
//           prerequisites stay unfinished.
//   reward  optional, small: items, or a loot crate for a random reward.
//           Claimed once per team at the Wise Monkey.
//   challenge  a quest that exists for its reward (a feat, not a step in the
//           tech tree). Never has prerequisites and nothing depends on it.
//           Drawn with its own emblem (public/js/challengeEmblems.js)
//           instead of an item icon.
//   hidden  not shown at all until its `reveal` goal is met (legendary things).
//   secret  shown as "???" until its prerequisites are done.
//   counter a server-side count shown as progress ('ancients').
//
// What a team sees (questStates): done and open quests (prerequisites done)
// can be read; the quests right after those show a grey title; anything
// further along a chain isn't shown, except where a quest done out of order
// needs it to connect back, as "???".
//
// The book never locks anything: every recipe, item and mechanic works
// whether or not its quest is shown. Progress is per team
// (server/teamProgress.js) and always recorded, so a goal met before its
// quest is shown counts at once.
//
// Goals:
//   { obtained: [ids] }  any of these has been in a member's inventory
//   { crafted: [ids] } / { placed: [ids] }
//   { event: 'name', count }  a milestone happened (count times)
//   { all: [goals] } / { any: [goals] }
import { BLOCK } from './blocks.js';
import { ITEM } from './itemIds.js';
import { METALS, FLUID, EXPLOSIVES, DRAWBRIDGE, FISHING, FLAG_GRAB_TIME, FLAG_CAPTURE_TIME, SIGNALS, ASSEMBLER } from './config.js';

const obtained = (...ids) => ({ obtained: ids });
const crafted = (...ids) => ({ crafted: ids });
const made = (...ids) => ({ any: [{ crafted: ids }, { placed: ids }] });
const event = (name, count = 1) => ({ event: name, count });
const items = (item, count) => [{ item, count }];

export const CHAPTERS = [
  { id: 'adventure', name: 'A Brand New Adventure', icon: BLOCK.WOOD, unlock: null,
    intro: 'Your island, your keep, and the first tools and discoveries.' },
  { id: 'business', name: 'Monkey Business', icon: ITEM.BRONZE_INGOT, unlock: { goal: obtained(ITEM.BRONZE_INGOT) },
    intro: 'What bronze makes possible: water, steam and the machines they drive.' },
  { id: 'beyond', name: 'Beyond the Island', icon: ITEM.DRAGON_SCALE, unlock: { discovery: true, goal: event('visit:center') },
    intro: 'Far islands and old secrets.' },
];

const HAMMERS = [ITEM.WOOD_HAMMER, ITEM.STONE_HAMMER, ITEM.BRONZE_HAMMER, ITEM.IRON_HAMMER];

export const QUESTS = [
  // ======== A Brand New Adventure ========
  { id: 'welcome', chapter: 'adventure', x: 0, y: 0, icon: BLOCK.WOOD, title: 'Welcome', goal: obtained(BLOCK.WOOD), long: true,
    text: ['Welcome to your island. Hold left click on a tree trunk to break it, and walk over what drops to pick it up.',
      `Your team spawns in its keep, beside your flag on its golden pedestal. To steal an enemy flag, stand on their pedestal for ${FLAG_GRAB_TIME} seconds, carry it home and stand on your own pedestal for ${FLAG_CAPTURE_TIME} seconds while your flag is there.`,
      'A team whose flag is captured can no longer respawn: each member who dies is out, and the last team standing wins. Fall off an island and the void takes you.',
      'I keep this book for your team. Quests complete by themselves when any of you does what they ask, and rewards wait here for you.'] },
  { id: 'workbench', chapter: 'adventure', x: 1, y: 0, deps: ['welcome'], icon: BLOCK.WORKBENCH, title: 'Workbench',
    goal: made(BLOCK.WORKBENCH), reward: items(BLOCK.TORCH, 8),
    text: ['Turn wood into planks (press E), and four planks into a workbench. Most tools, weapons and machines are made at one.'] },
  { id: 'hammer', chapter: 'adventure', x: 2, y: 0, deps: ['workbench'], icon: ITEM.WOOD_HAMMER, title: 'Hammer', goal: obtained(...HAMMERS),
    text: ['Hammers break what hands can\'t. A wood hammer breaks stone; stone, bronze and iron hammers break harder ores and walls.'] },
  { id: 'furnace', chapter: 'adventure', x: 3, y: 0, deps: ['hammer'], icon: BLOCK.FURNACE, title: 'Furnace',
    goal: made(BLOCK.FURNACE), reward: items(ITEM.CHARCOAL, 4),
    text: ['Eight stone make a furnace. It smelts ore into ingots, wood into charcoal and sand into glass, with fuel in the bottom slot.'] },
  { id: 'bronze', chapter: 'adventure', x: 4, y: 0, deps: ['furnace'], icon: ITEM.BRONZE_INGOT, title: 'Bronze',
    goal: obtained(ITEM.BRONZE_INGOT), reward: items(ITEM.TIN_INGOT, 2),
    text: [`Copper and tin ore need a stone hammer; tin is rare at home but common on the small islands. An Alloy Furnace (a furnace and ${METALS.crafting.alloyFurnaceCopper} copper ingots) turns ${METALS.alloy.copper} copper and ${METALS.alloy.tin} tin into ${METALS.alloy.output} bronze.`] },
  { id: 'fishing', chapter: 'adventure', x: 1, y: 1, deps: ['workbench'], icon: ITEM.WOOD_FISHING_ROD, title: 'Fishing',
    goal: { any: [event('fishCaught:water'), event('fishCaught:void'), event('fishCaught:lava')] }, reward: items(ITEM.BREAD, 4),
    text: [`A rod is ${FISHING.craft.woodRodWood} wood and ${FISHING.craft.woodRodSilk} silk (Crawlers drop it). Right click the rod in your inventory to pick bait, cast into water or the deep void, and reel in when the rod tip dips.`] },
  { id: 'farming', chapter: 'adventure', x: 2, y: 1, deps: ['workbench'], icon: ITEM.WHEAT, title: 'Farming',
    goal: obtained(ITEM.WHEAT), reward: items(ITEM.WHEAT_SEEDS, 4),
    text: ['A hoe tills grass into farmland, and grass tufts broken with it sometimes give seeds. Plant them, and right click ripe wheat to harvest it.'] },
  { id: 'gunpowder', chapter: 'adventure', x: 3, y: 1, deps: ['farming', 'furnace'], icon: ITEM.GUNPOWDER, title: 'Gunpowder',
    goal: crafted(ITEM.GUNPOWDER), reward: items(ITEM.GRENADE, 2),
    text: [`Sulfur grows from sulfur seeds (found in loot or sold by the Sky Merchant), and charcoal comes from smelting wood. ${EXPLOSIVES.gunpowder.craftSulfur} sulfur and ${EXPLOSIVES.gunpowder.craftCharcoal} charcoal make gunpowder, for grenades, explosive barrels and the lighter.`] },
  { id: 'iron', chapter: 'adventure', x: 0, y: 2, icon: ITEM.IRON_INGOT, title: 'Iron', goal: obtained(ITEM.IRON_INGOT),
    text: ['Iron ore needs a bronze hammer, but iron also comes from the Sky Merchant, from dragons and from loot. It makes the strongest tools, walls and turrets.'] },
  { id: 'tame', chapter: 'adventure', x: 1, y: 2, icon: ITEM.MONKEY_EGG, title: 'Taming a Monkey',
    goal: event('tame'), reward: items(ITEM.BREAD, 3), long: true,
    text: ['Wild monkeys live on the islands. Right click one and win its little game, and it joins your team.',
      'Right click a tamed monkey to give it a job. Hover over a role or a setting to see what it does. Give it a tool in its tool slot and armor in its armor slot.',
      'Example, a Lumberjack: pick Lumberjack, click Tree sites and click a few tree trunks in the world, then click a chest for Destinations. Put a hammer in its tool slot (a better one chops faster). It fells each grown tree, replants a sapling and carries the wood to the chest.'] },
  { id: 'merchant', chapter: 'adventure', x: 2, y: 2, icon: ITEM.GOLD_COIN, title: 'The Sky Merchant',
    goal: event('merchantTrade'), reward: items(ITEM.GOLD_COIN, 5), long: true,
    text: ['Ask me for a Merchant Depot (the button at the top of this book) and place it right on the far edge of your island, facing away from the center, with open sky in front.',
      'Each morning a merchant\'s airship docks there until nightfall. Right click him to trade: he buys resources and goods for gold coins and sells what your islands lack. Items left in the depot\'s selling slots sell by themselves while he is docked.'] },
  { id: 'dragons', chapter: 'adventure', x: 3, y: 2, icon: ITEM.DRAGON_SCALE, title: 'Dragons',
    goal: { any: [event('kill:dragon'), obtained(ITEM.DRAGON_SCALE)] }, reward: items(ITEM.LOOT_CRATE, 1),
    text: ['Dragons guard the central island and their roosts. Hurt one and it hunts you, burning through trees and wood, so fight from behind stone. Eight of their scales make armor fire can\'t touch.'] },
  { id: 'signals', chapter: 'adventure', x: 4, y: 1, deps: ['furnace'], icon: BLOCK.SIGNAL_WIRE, title: 'Signals',
    goal: { any: [made(BLOCK.SIGNAL_WIRE), event('signalUsed')] }, reward: items(BLOCK.LEVER, 2),
    text: [`A copper ingot makes ${SIGNALS.craft.wirePerCopper} signal wire. Wire carries power up to ${SIGNALS.wireRange} blocks from levers, buttons, pressure plates, day sensors and clocks to doors, drawbridges, TNT and lamps; gates combine signals and start a fresh ${SIGNALS.wireRange}, and a Monkey Signal beside a monkey's home switches it on and off.`] },
  { id: 'blueprints', chapter: 'adventure', x: 4, y: 2, icon: ITEM.BLUEPRINT, title: 'Blueprints',
    goal: obtained(ITEM.BLUEPRINT), reward: items(ITEM.CHARCOAL, 4),
    text: ['A Blueprint Workbench saves the blocks in a box beside it as a Blueprint, or makes a ready-made one; its editor reworks a copy block by block. Put one back in a workbench, place it, and Builder monkeys that work for that workbench build it from their supply chests.'] },
  { id: 'eels', chapter: 'beyond', x: 0, y: 2, icon: ITEM.RIFT_ORB, title: 'Void Eels',
    goal: event('kill:eel'), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Something moves in the void below the islands, mostly after dark, and it doesn\'t like you hanging over the edge. Kill one.'] },

  // ---- Challenges ----
  { id: 'flagRaider', chapter: 'adventure', x: 0, y: 4, challenge: true, emblem: 'flagRaider', title: 'Flag Raider',
    goal: event('flagCaptured'), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Capture an enemy flag.'] },
  { id: 'dragonSlayer', chapter: 'adventure', x: 1, y: 4, challenge: true, emblem: 'dragonSlayer', title: 'Dragon Slayer',
    goal: event('kill:dragon', 3), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Kill three dragons.'] },
  { id: 'goblinBane', chapter: 'adventure', x: 2, y: 4, challenge: true, emblem: 'goblinBane', title: 'Goblin Bane',
    goal: event('kill:goblin', 25), reward: items(ITEM.LOOT_CRATE, 2),
    text: ['Kill 25 goblins.'] },
  { id: 'deepWaters', chapter: 'adventure', x: 3, y: 4, challenge: true, emblem: 'deepWaters', title: 'Deep Waters',
    goal: event('fishCaught:void', 10), reward: items(ITEM.GOLDEN_BEEF, 3),
    text: ['Catch ten things from the deep void.'] },
  { id: 'merchantPrince', chapter: 'adventure', x: 4, y: 4, challenge: true, emblem: 'merchantPrince', title: 'Merchant Prince',
    goal: event('merchantSale', 200), reward: items(ITEM.GOLD_COIN, 10),
    text: ['Earn 200 gold coins from the Sky Merchant, by hand or through your depot.'] },
  { id: 'assemblyLine', chapter: 'adventure', x: 5, y: 4, challenge: true, emblem: 'assemblyLine', title: 'Assembly Line',
    goal: event('assemblerCrafted', 50), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Have Steam Assemblers craft 50 times.'] },

  // ======== Monkey Business ========
  { id: 'waterworks', chapter: 'business', x: 0, y: 0, icon: BLOCK.FLUID_PUMP, title: 'Waterworks',
    goal: made(BLOCK.FLUID_PUMP), reward: items(BLOCK.BRONZE_PIPE, 8), long: true,
    text: [`A bronze ingot makes ${FLUID.craft.pipeCount} pipes. A pump (${FLUID.craft.pumpBronze} bronze and a pipe) touching water pushes it into the pipes connected to it, and pipes carry water and steam between machines.`,
      `A fluid tank (${FLUID.craft.tankBronze} bronze, ${FLUID.craft.tankGlass} glass) stores ${FLUID.tankCapacity} units, and tanks side by side join up. Crouch and right click a pipe where it meets a machine to choose that connection: blue in, orange out, none automatic.`] },
  { id: 'steam', chapter: 'business', x: 1, y: 0, deps: ['waterworks'], icon: BLOCK.BOILER, title: 'Steam Power',
    goal: obtained(ITEM.IRON_DUST, ITEM.COPPER_DUST, ITEM.TIN_DUST), reward: items(ITEM.CHARCOAL, 8),
    text: [`A boiler (a furnace and ${FLUID.craft.boilerBronze} bronze) burns fuel to turn piped water into steam. Pipe the steam to a crusher, which grinds each ore into ${FLUID.crusherOreDust} dust: twice the metal.`] },
  { id: 'drawbridge', chapter: 'business', x: 2, y: 0, deps: ['steam'], icon: BLOCK.DRAWBRIDGE, title: 'Drawbridge',
    goal: { all: [made(BLOCK.DRAWBRIDGE), event('drawbridgeExtended')] },
    text: [`A drawbridge (${DRAWBRIDGE.craftBronze} bronze, ${DRAWBRIDGE.craftIron} iron, a pipe) lays a bridge of planks from a platform's edge on steam, and only your team can work it.`] },
  { id: 'assembler', chapter: 'business', x: 1, y: 1, deps: ['steam'], icon: BLOCK.STEAM_ASSEMBLER, title: 'Steam Assembler',
    goal: made(BLOCK.STEAM_ASSEMBLER), reward: items(BLOCK.CHEST, 2),
    text: [`A Steam Assembler crafts the recipe you choose from the chests touching it and hands it to whatever is on its output side, for ${ASSEMBLER.steamPerCraft} steam a craft.`] },
  { id: 'lavaFishing', chapter: 'business', x: 0, y: 1, icon: ITEM.BRONZE_FISHING_ROD, title: 'Lava Fishing',
    goal: event('fishCaught:lava'), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: [`A bronze rod (a wooden rod and ${FISHING.craft.bronzeRodBronze} bronze) can fish in lava, and pulls richer catches everywhere.`] },

  // ======== Beyond the Island ========
  { id: 'fireIsland', chapter: 'beyond', x: 0, y: 0, icon: ITEM.LAVA_BUCKET, title: 'The Fire Island',
    goal: event('visit:fire'), reward: items(ITEM.LOOT_CRATE, 1),
    text: ['They say one island burns, low beneath the others, with a temple at its heart. Set foot on it.'] },
  { id: 'dragonLord', chapter: 'beyond', x: 1, y: 0, deps: ['fireIsland'], secret: true, icon: ITEM.DRAGON_HEART, title: 'The Dragon Lord',
    goal: obtained(ITEM.DRAGON_CROWN, ITEM.DRAGON_HEART), reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Something older than dragons sleeps beyond the temple\'s fire. Wake it, and defeat it.'] },
  { id: 'frozenIsland', chapter: 'beyond', x: 0, y: 1, icon: BLOCK.PACKED_ICE, title: 'The Frozen Island',
    goal: event('visit:ice'), reward: items(ITEM.LOOT_CRATE, 1),
    text: ['Somewhere among the outer islands floats one of snow and ice. Its glacier, they say, is not solid all the way through.'] },
  { id: 'ancients', chapter: 'beyond', x: 1, y: 1, hidden: true, icon: ITEM.ANCIENT_WATER_MONKEY_EGG, title: 'Ancient Monkeys',
    reveal: { any: [event('meet:ancientWaterMonkey'), event('meet:ancientLightningMonkey'), event('meet:ancientFireMonkey'),
      event('meet:ancientIceMonkey')] },
    goal: event('meet:allAncients'), counter: 'ancients', reward: items(ITEM.IRONBOUND_CRATE, 1),
    text: ['Monkeys older than any shrine keep to the hidden corners of the world. You have found one. Find them all.'] },
];

export const questById = new Map(QUESTS.map((q) => [q.id, q]));
export const chapterById = new Map(CHAPTERS.map((c) => [c.id, c]));

// What opens a chapter by progress: its own goal, and for a discovery chapter
// also any goal or reveal of its quests. (Completing any of its quests opens
// any chapter too; server/quests.js.)
const UNLOCK_GOALS = new Map(CHAPTERS.filter((c) => c.unlock).map((c) => [c.id, !c.unlock.discovery ? c.unlock.goal
  : { any: [c.unlock.goal, ...QUESTS.filter((q) => q.chapter === c.id).flatMap((q) => [q.goal, q.reveal])].filter(Boolean) }]));
export function unlockGoal(chapter) { return UNLOCK_GOALS.get(chapter.id) ?? null; }

// Whether a goal is met by a team's progress.
export function goalMet(goal, progress) {
  if (!goal) return false;
  if (goal.all) return goal.all.every((g) => goalMet(g, progress));
  if (goal.any) return goal.any.some((g) => goalMet(g, progress));
  if (goal.obtained) return goal.obtained.some((id) => progress.obtained.has(id));
  if (goal.crafted) return goal.crafted.some((id) => progress.crafted.has(id));
  if (goal.placed) return goal.placed.some((id) => progress.placed.has(id));
  if (goal.event) return (progress.events.get(goal.event) ?? 0) >= (goal.count ?? 1);
  return false;
}

// [have, need] for a counted milestone goal, else null.
export function goalCount(goal, progress) {
  return goal?.event && (goal.count ?? 1) > 1 ? [Math.min(goal.count, progress.events.get(goal.event) ?? 0), goal.count] : null;
}

// A team's book state, the same rules on server and client:
//   unlocked  Set of chapter ids opened by progress
//   completed Set of quest ids done
//   revealed  Set of hidden quest ids whose reveal goal is met
export function chapterOpen(chapter, unlocked) {
  return !chapter.unlock || unlocked.has(chapter.id);
}

// What a team sees of each quest in a chapter: Map id -> 'done' | 'open'
// (prerequisites done) | 'next' (right after a done or open quest: grey
// title) | 'unknown' ("???": a secret quest that is next, or an unfinished
// prerequisite a shown quest needs to connect back). Quests not in the map
// aren't shown. Empty while the chapter is locked.
export function questStates(chapterId, book) {
  const states = new Map(), chapter = chapterById.get(chapterId);
  if (!chapter || !chapterOpen(chapter, book.unlocked)) return states;
  const list = QUESTS.filter((q) => q.chapter === chapterId);
  const depsDone = (q) => (q.deps ?? []).every((d) => book.completed.has(d));
  const concealed = (q) => q.hidden && !book.completed.has(q.id) && !book.revealed.has(q.id);
  const reached = (q) => !concealed(q) && (book.completed.has(q.id) || depsDone(q));
  for (const q of list) {
    if (book.completed.has(q.id)) states.set(q.id, 'done');
    else if (concealed(q)) continue;
    else if (depsDone(q)) states.set(q.id, 'open');
    else if ((q.deps ?? []).some((d) => reached(questById.get(d)))) states.set(q.id, q.secret ? 'unknown' : 'next');
  }
  // Unfinished prerequisites behind anything shown appear as "???", back to
  // something visible, so a quest done out of order stays connected.
  const stack = [...states.keys()];
  while (stack.length) {
    for (const d of questById.get(stack.pop()).deps ?? []) {
      if (!states.has(d)) { states.set(d, 'unknown'); stack.push(d); }
    }
  }
  return states;
}

// A reward the team can claim now.
export function rewardWaiting(quest, book) {
  return !!quest.reward && book.completed.has(quest.id) && !book.claimed.has(quest.id);
}

// Something new in a chapter for one player: it opened, or a quest in it
// completed, since they last looked at it. seen: { chapters: Set, quests: Set }.
export function chapterNews(chapter, book, seen) {
  if (!chapterOpen(chapter, book.unlocked)) return false;
  if (!seen.chapters.has(chapter.id)) return true;
  return QUESTS.some((q) => q.chapter === chapter.id && book.completed.has(q.id) && !seen.quests.has(q.id));
}
