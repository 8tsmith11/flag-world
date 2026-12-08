// Checks for the Wise Monkey's quest book.
//
// Data: ids, chapters (A Brand New Adventure open, Monkey Business on
// bronze, Beyond the Island a discovery), short text (longer only where
// marked `long`), a short book, prerequisites within a chapter and without
// cycles, challenges (own emblem, no prerequisites, nothing depending on
// them), small rewards, a tidy graph (one quest per cell, no line through a
// quest, no crossing lines), every milestone recorded by the server, and
// Monkey Business holding only what needs bronze.
//
// A real match: what a fresh team sees (open, next, nothing further along),
// quests done out of order (complete, pay, open what follows, prerequisites
// still unfinished and shown as "???" where needed), a quest in a locked
// chapter opening it, bronze opening Monkey Business, the central island
// opening Beyond the Island (secret and hidden quests), meeting every
// Ancient Monkey, no notices, team sync, per-player "!" marks, simultaneous
// claims paid once, claims only near the Wise Monkey, reconnecting and saves.
//   node scripts/quest-check.js
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CHAPTERS, QUESTS, questById, chapterById, unlockGoal, questStates, chapterNews, rewardWaiting } from '../shared/quests.js';
import { EMBLEMS } from '../public/js/challengeEmblems.js';
import { RECIPES } from '../shared/recipes.js';
import { BLOCK } from '../shared/blocks.js';
import { ITEM, getItemDef } from '../shared/items.js';
import { NPC } from '../shared/config.js';
import { TEAMS, S2C, C2S } from '../shared/protocol.js';
import { NPC_KIND } from '../shared/npcs.js';
import { Game } from '../server/game.js';
import { QuestBook, ANCIENT_KINDS, saveSeen, loadSeen } from '../server/quests.js';

// ---- Data ----
const goalItems = (goal) => !goal ? [] : goal.all || goal.any ? (goal.all ?? goal.any).flatMap(goalItems)
  : [...(goal.obtained ?? []), ...(goal.crafted ?? []), ...(goal.placed ?? [])];
const goalEvents = (goal) => !goal ? [] : goal.all || goal.any ? (goal.all ?? goal.any).flatMap(goalEvents) : goal.event ? [goal.event] : [];
const words = (q) => q.text.join(' ').split(/\s+/).filter(Boolean).length;
const MAX_WORDS = 55, MAX_LONG_WORDS = 130, MAX_MILESTONES = 24;
{
  assert.equal(new Set(QUESTS.map((q) => q.id)).size, QUESTS.length, 'duplicate quest ids');
  assert.deepEqual(CHAPTERS.map((c) => c.name), ['A Brand New Adventure', 'Monkey Business', 'Beyond the Island']);
  for (const c of CHAPTERS) assert.ok(!/\bchapter\s+(I|II|III|\d)\b/i.test(c.name) && Number.isInteger(c.icon) && c.intro, `${c.id}: numbered, or no icon or intro`);
  assert.ok(!/Chapter (I|II|III)\b/.test(QUESTS.map((q) => q.text.join(' ')).join(' ')), 'quest text numbers a chapter');
  assert.equal(chapterById.get('adventure').unlock, null, 'A Brand New Adventure must be open from the start');
  assert.deepEqual(unlockGoal(chapterById.get('business')), { obtained: [ITEM.BRONZE_INGOT] }, 'Monkey Business must unlock on bronze');
  assert.ok(chapterById.get('beyond').unlock.discovery, 'Beyond the Island must be a discovery chapter');
  for (const c of CHAPTERS) assert.ok(!c.unlock?.text && !c.regions, `${c.id}: unlock hints and regions are gone from the book`);
  assert.ok(QUESTS.filter((q) => !q.challenge).length <= MAX_MILESTONES, 'the book is growing back: only key technologies and findings');

  for (const q of QUESTS) {
    assert.ok(chapterById.has(q.chapter), `${q.id}: unknown chapter`);
    assert.ok(q.title && q.text?.length && q.goal, `${q.id}: missing title, text or goal`);
    assert.ok(words(q) <= (q.long ? MAX_LONG_WORDS : MAX_WORDS), `${q.id}: ${words(q)} words is too long${q.long ? '' : ' (mark it long only for a genuinely complex system)'}`);
    if (q.challenge) {
      assert.ok(q.emblem && EMBLEMS[q.emblem] && q.icon === undefined, `${q.id}: a challenge needs its own emblem (public/js/challengeEmblems.js)`);
      assert.ok(!q.deps?.length && !QUESTS.some((o) => o.deps?.includes(q.id)), `${q.id}: challenges stand alone`);
      assert.ok(q.reward, `${q.id}: a challenge exists for its reward`);
    } else assert.ok(Number.isInteger(q.icon) && getItemDef(q.icon)?.name && !q.emblem, `${q.id}: missing item icon`);
    assert.ok(!q.hidden || q.reveal, `${q.id}: hidden without a reveal goal`);
    assert.ok(!('links' in q), `${q.id}: dashed links are gone; use deps only for real steps`);
    for (const id of [...goalItems(q.goal), ...goalItems(q.reveal)]) assert.ok(getItemDef(id)?.name, `${q.id}: goal names an unknown item ${id}`);
    for (const d of q.deps ?? []) {
      assert.ok(questById.has(d), `${q.id}: unknown prerequisite ${d}`);
      assert.equal(questById.get(d).chapter, q.chapter, `${q.id}: ${d} is in another chapter`);
    }
    for (const { item, count } of q.reward ?? []) assert.ok(getItemDef(item)?.name && count <= 10, `${q.id}: unknown or large reward`);
  }
  assert.equal(new Set(QUESTS.filter((q) => q.challenge).map((q) => q.emblem)).size, QUESTS.filter((q) => q.challenge).length, 'two challenges share an emblem');
  assert.ok(QUESTS.some((q) => q.reward?.some(({ item }) => getItemDef(item).crate)) && QUESTS.some((q) => q.reward?.some(({ item }) => !getItemDef(item).crate)),
    'rewards should mix set items and random loot crates');
  // No cycles in prerequisites.
  const visiting = new Set(), done = new Set();
  const visit = (id) => {
    assert.ok(!visiting.has(id), `prerequisite cycle through ${id}`);
    if (done.has(id)) return;
    visiting.add(id); for (const d of questById.get(id).deps ?? []) visit(d); visiting.delete(id); done.add(id);
  };
  QUESTS.forEach((q) => visit(q.id));

  for (const c of CHAPTERS) {
    const list = QUESTS.filter((q) => q.chapter === c.id);
    assert.ok(list.filter((q) => !q.deps?.length).length >= 2, `${c.id}: one linear chain`);
    // Layout: one quest per cell, no line through another quest, no crossing lines.
    assert.equal(new Set(list.map((q) => `${q.x},${q.y}`)).size, list.length, `${c.id}: two quests share a cell`);
    const edges = list.flatMap((q) => (q.deps ?? []).map((d) => [questById.get(d), q]));
    const segDist = (p, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
    };
    const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    for (const [a, b] of edges) for (const q of list) if (q !== a && q !== b) assert.ok(segDist(q, a, b) > 0.45, `${c.id}: line ${a.id}-${b.id} runs through ${q.id}`);
    for (const [i, [a, b]] of edges.entries()) for (const [c2, d] of edges.slice(i + 1)) {
      assert.ok(!(side(a, b, c2) * side(a, b, d) < 0 && side(c2, d, a) * side(c2, d, b) < 0), `${c.id}: lines ${a.id}-${b.id} and ${c2.id}-${d.id} cross`);
    }
  }

  // Every milestone a quest or chapter waits for is recorded on the server.
  const server = readdirSync('server').filter((f) => f.endsWith('.js')).map((f) => readFileSync(`server/${f}`, 'utf8')).join('\n');
  const allEvents = new Set([...QUESTS.flatMap((q) => [...goalEvents(q.goal), ...goalEvents(q.reveal)]),
    ...CHAPTERS.flatMap((c) => c.unlock ? goalEvents(unlockGoal(c)) : [])]);
  for (const e of allEvents) {
    const prefix = e.split(':')[0];
    assert.ok(server.includes(`'${e}'`) || server.includes(`\`${prefix}:\${`), `nothing on the server records the ${e} milestone`);
  }
  // Monkey Business holds only what needs bronze.
  const bronzeMade = new Set([ITEM.BRONZE_INGOT, BLOCK.IRON_ORE, ITEM.IRON_DUST, ITEM.COPPER_DUST, ITEM.TIN_DUST,
    ...RECIPES.filter((r) => r.inputs.some((i) => i.item === ITEM.BRONZE_INGOT)).map((r) => r.output)]);
  for (const q of QUESTS.filter((q) => q.chapter === 'business')) {
    assert.ok(goalItems(q.goal).some((i) => bronzeMade.has(i)) || goalEvents(q.goal).includes('fishCaught:lava'),
      `${q.id} is in Monkey Business but doesn't need bronze`);
  }
}

// ---- Visibility rules, on a bare book ----
{
  const bare = (completed = [], unlocked = [], revealed = []) => ({ unlocked: new Set(unlocked), completed: new Set(completed), revealed: new Set(revealed) });
  const fresh = questStates('adventure', bare());
  assert.equal(fresh.get('welcome'), 'open');
  assert.equal(fresh.get('workbench'), 'next');
  for (const id of ['iron', 'tame', 'merchant', 'dragons', 'flagRaider']) assert.equal(fresh.get(id), 'open', `${id} should be open from the start`);
  assert.equal(QUESTS.find((q) => q.id === 'eels').chapter, 'beyond', 'Void Eels belongs in Beyond the Island');
  for (const id of ['hammer', 'furnace', 'bronze', 'farming', 'fishing', 'gunpowder']) assert.ok(!fresh.has(id), `${id} shows on a fresh book`);
  const afterBench = questStates('adventure', bare(['welcome', 'workbench']));
  for (const id of ['hammer', 'farming', 'fishing']) assert.equal(afterBench.get(id), 'open');
  for (const id of ['furnace', 'gunpowder']) assert.equal(afterBench.get(id), 'next');
  assert.ok(!afterBench.has('bronze'));
  // Out of order: a furnace with only Welcome done.
  const early = questStates('adventure', bare(['welcome', 'furnace']));
  assert.equal(early.get('furnace'), 'done');
  assert.equal(early.get('bronze'), 'open', 'a quest done out of order did not open the next one');
  assert.equal(early.get('workbench'), 'open');
  assert.equal(early.get('hammer'), 'next');
  // Nothing done at all: the whole chain behind it shows as "???" back to Welcome.
  const lone = questStates('adventure', bare(['bronze']));
  assert.equal(lone.get('bronze'), 'done');
  assert.equal(lone.get('welcome'), 'open');
  assert.equal(lone.get('workbench'), 'next');
  for (const id of ['hammer', 'furnace']) assert.equal(lone.get(id), 'unknown', `${id} should be "???" to connect bronze back`);
  assert.ok(questStates('business', bare()).size === 0, 'a locked chapter shows quests');
}

// ---- A match: team 0 has two players, team 1 one ----
const game = new Game(); game.worldSize = 'small'; game.hostId = 1; game.nextId = 4;
const sent = new Map();
const socketFor = (id) => ({ readyState: 1, send: (data) => { if (typeof data !== 'string') return; const msg = JSON.parse(data); (sent.get(id) ?? sent.set(id, []).get(id)).push(msg); } });
const sessions = new Map();
for (const [id, team] of [[1, 0], [2, 0], [3, 1]]) {
  const session = { socket: socketFor(id), creative: false, localHost: false };
  sessions.set(id, session);
  game.members.set(id, { id, name: `Test ${id}`, team, color: TEAMS[team].color, ready: true, session });
}
const log = console.log; console.log = () => {};
game.startMatch(game.members.get(1), { seed: '3' });
console.log = log;
const [a, b, enemy] = [1, 2, 3].map((id) => game.players.get(id));
for (const id of [1, 2, 3]) sessions.get(id).player = game.players.get(id);
const books = (id) => (sent.get(id) ?? []).flatMap((m) => m.type === S2C.QUESTS ? [m] : m.quests ? [m.quests] : []);
const latest = (id) => books(id).at(-1);
const clear = () => sent.clear();
const book = (team) => game.quests.of(team);
const tick = () => game.quests.update();
const progress = game.teamProgress;
const notices = (id) => (sent.get(id) ?? []).filter((m) => m.type === S2C.NOTICE);
const clientBook = (msg) => ({ unlocked: new Set(msg.unlocked), completed: new Set(msg.completed), claimed: new Set(msg.claimed),
  revealed: new Set(msg.revealed) });
const seenOf = (msg) => ({ chapters: new Set(msg.seen.chapters), quests: new Set(msg.seen.quests) });
const send = (id, msg) => game.handleMessage(sessions.get(id), JSON.stringify(msg));

for (const id of [1, 2, 3]) {
  const first = books(id)[0];
  assert.ok(first && first.seen, `player ${id} got no quest book on joining`);
  assert.deepEqual(first.unlocked, [], 'a chapter was unlocked from the start');
  assert.ok(chapterNews(chapterById.get('adventure'), clientBook(first), seenOf(first)), 'a new player\'s first chapter should be marked new');
}
clear();

// A standalone quest completes; only for its team; teammates told; no notices.
progress.of(0).obtained.add(ITEM.IRON_INGOT);
tick();
assert.ok(book(0).completed.has('iron') && !book(1).completed.has('iron'));
for (const id of [1, 2]) assert.ok(latest(id)?.completed.includes('iron'), `teammate ${id} was not told`);
assert.ok(!books(3).some((m) => m.completed.includes('iron')), 'team 1 was sent team 0\'s progress');
assert.ok(books(1).every((m) => !m.open), 'a team update opened the book');

// Out of order: team 0 places a looted furnace before making anything.
progress.placed(0, BLOCK.FURNACE);
tick();
assert.ok(book(0).completed.has('furnace'), 'a quest done before its prerequisites did not complete');
assert.ok(!book(0).completed.has('hammer') && !book(0).completed.has('workbench'), 'prerequisites completed themselves');
let states = questStates('adventure', clientBook(latest(1)));
assert.equal(states.get('bronze'), 'open');
assert.equal(states.get('hammer'), 'unknown');

// A quest in a locked chapter opens it: team 1 places a pump with no bronze.
progress.placed(1, BLOCK.FLUID_PUMP);
tick();
assert.ok(book(1).unlocked.has('business') && book(1).completed.has('waterworks'), 'a quest done in a locked chapter did not open it');
assert.ok(!book(0).unlocked.has('business'));
// Bronze opens Monkey Business for team 0.
b.inventory.add(ITEM.BRONZE_INGOT, 1); b.inventoryDirty = true;
game.update(); tick();
assert.ok(book(0).unlocked.has('business') && book(0).completed.has('bronze'), 'bronze did not open Monkey Business');
for (const id of [1, 2]) assert.ok(latest(id).unlocked.includes('business'));
assert.ok(!book(0).unlocked.has('beyond'));

// Beyond the Island: the central island opens it.
const center = game.world.islands.find((i) => i.kind === 'center');
Object.assign(a.state, { x: center.x + 0.5, z: center.z + 0.5 });
game.noteDiscoveries(); tick();
assert.ok(book(0).unlocked.has('beyond'), 'the central island did not open Beyond the Island');
states = questStates('beyond', clientBook(latest(1)));
assert.equal(states.get('fireIsland'), 'open');
assert.equal(states.get('frozenIsland'), 'open');
assert.equal(states.get('dragonLord'), 'unknown', 'the Dragon Lord should stay "???" until the fire island');
assert.ok(!states.has('ancients'), 'Ancient Monkeys showed before meeting one');
progress.discover(0, 'visit:fire'); tick();
assert.equal(questStates('beyond', clientBook(latest(1))).get('dragonLord'), 'open');

// Ancient Monkeys: meeting one reveals the quest; meeting all completes it.
const ancients = [...game.npcs.values()].filter((n) => ANCIENT_KINDS.includes(n.npc));
assert.ok(ancients.length >= 1, 'this world has no Ancient Monkeys');
const talkTo = (player, npc) => {
  Object.assign(player.state, { x: npc.state.x + 0.8, y: npc.state.y, z: npc.state.z, vx: 0, vy: 0, vz: 0 });
  player.nextTalkTick = 0; game.talk(player, npc.id);
};
talkTo(a, ancients[0]); tick();
assert.ok(latest(1).revealed.includes('ancients'), 'meeting an Ancient Monkey did not reveal its quest');
assert.deepEqual(latest(1).counts.ancients, [1, ancients.length]);
assert.equal(book(0).completed.has('ancients'), ancients.length === 1);
for (const npc of ancients.slice(1)) talkTo(a, npc);
tick();
assert.ok(book(0).completed.has('ancients'), 'meeting every Ancient Monkey did not complete the quest');
assert.ok(NPC.talkReach > 0.8);

// No notices for quests, ever.
for (const id of [1, 2, 3]) assert.ok(!notices(id).some((m) => m.kind === 'quest'), `player ${id} got a quest notice`);

// "!" marks are per player: player 1 looks at A Brand New Adventure.
const wise = (team) => [...game.npcs.values()].find((n) => n.npc === NPC_KIND.WISE_MONKEY && n.team === team);
const goTo = (player, npc) => Object.assign(player.state, { x: npc.state.x + 1, y: npc.state.y, z: npc.state.z, vx: 0, vy: 0, vz: 0 });
for (const p of [a, b]) { goTo(p, wise(0)); game.quests.open(p); }
send(1, { type: C2S.QUEST_ACTION, action: 'seen', chapter: 'adventure' });
assert.ok(!chapterNews(chapterById.get('adventure'), clientBook(latest(1)), seenOf(latest(1))), 'looking did not clear the "!"');
assert.ok(chapterNews(chapterById.get('adventure'), clientBook(latest(2)), seenOf(latest(2))), 'one player looking cleared a teammate\'s "!"');
send(1, { type: C2S.QUEST_ACTION, action: 'seen', chapter: 'beyond' });
progress.of(0).obtained.add(BLOCK.WOOD); tick();
assert.ok(chapterNews(chapterById.get('adventure'), clientBook(latest(1)), seenOf(latest(1))), 'a new completion did not mark the chapter');

// Claims: unfinished and unknown quests pay nothing; an out-of-order quest pays.
const count = (player, item) => player.inventory.slots.reduce((n, s) => n + (s?.item === item ? s.count : 0), 0);
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'farming' });
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'nonsense' });
assert.ok(!book(0).claimed.has('farming'));
const charcoal = count(a, ITEM.CHARCOAL);
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'furnace' });
assert.equal(count(a, ITEM.CHARCOAL) - charcoal, 4, 'a quest done out of order did not pay');
// Simultaneous claims are paid once; a random reward is a crate.
progress.placed(0, BLOCK.WORKBENCH); tick();
const before = count(a, BLOCK.TORCH) + count(b, BLOCK.TORCH);
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'workbench' });
send(2, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'workbench' });
send(2, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'workbench' });
assert.equal(count(a, BLOCK.TORCH) + count(b, BLOCK.TORCH) - before, 8, 'the reward was paid more or less than once');
for (const id of [1, 2]) assert.ok(latest(id).claimed.includes('workbench'), `teammate ${id} did not see the claim`);
assert.ok(books(2).some((m) => m.open && /already claimed/.test(m.message ?? '')), 'the second claimer was not told');
assert.ok(!rewardWaiting(questById.get('workbench'), clientBook(latest(2))));
const crates = count(a, ITEM.LOOT_CRATE);
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'fireIsland' });
assert.equal(count(a, ITEM.LOOT_CRATE) - crates, 1, 'a crate reward was not paid');
// Far from the Wise Monkey nothing can be claimed.
progress.event(0, 'tame'); tick();
a.state.x += 40;
send(1, { type: C2S.QUEST_ACTION, action: 'claim', quest: 'tame' });
assert.ok(!book(0).claimed.has('tame'), 'claimed away from the Wise Monkey');

// Reconnecting: the book and this player's marks arrive with the world.
game.disconnect(sessions.get(1));
clear();
assert.ok(game.reclaim({ socket: socketFor(1), creative: false, localHost: false }, 'Test 1'));
const rejoined = books(1)[0];
assert.ok(rejoined && rejoined.unlocked.includes('business') && rejoined.claimed.includes('workbench') && rejoined.seen.chapters.includes('beyond'),
  'a reconnecting player did not get the team\'s book and their marks');

// Saves keep chapters, completions and claims, and each player's marks.
const saved = JSON.parse(JSON.stringify(game.quests.save()));
const loaded = new QuestBook(game); loaded.load(saved);
for (const team of [0, 1]) for (const key of ['unlocked', 'completed', 'claimed']) {
  assert.deepEqual([...loaded.of(team)[key]].sort(), [...book(team)[key]].sort());
}
const old = new QuestBook(game); old.load([{ team: 0, completed: ['wood', 'removedQuest', 'iron'], claimed: ['crusher', 'workbench'] }]);
assert.deepEqual([...old.of(0).completed], ['iron'], 'unknown quest ids were kept');
assert.deepEqual([...old.of(0).claimed], ['workbench'], 'a claim was lost (its reward could be claimed twice)');
const copy = {}; loadSeen(copy, JSON.parse(JSON.stringify(saveSeen(a))));
assert.deepEqual([...copy.questSeen.chapters].sort(), [...a.questSeen.chapters].sort(), 'seen marks not saved');

console.log('OK: quest data (short text, short book, challenges with emblems, rewards, layout, milestones recorded, Monkey Business only for bronze),',
  'visibility (open, next, "???" back to what you know), out-of-order completion and rewards, locked chapters opened by their quests,',
  'bronze, the central island, secret and hidden quests, Ancient Monkeys, no notices, per-player "!" marks, claims paid once and only',
  'near the Wise Monkey, reconnecting, saves');
process.exit(0);
