// Each team's quest book (data and rules in shared/quests.js): which
// chapters it has opened, which quests its progress completes, which
// rewards it has claimed (once per team, whoever claims), and keeping every
// member's copy in step.
//
// A quest completes whenever its goal is met, whether or not its
// prerequisites are done: team progress (server/teamProgress.js) records
// what any member does at all times, so completion is just a reading of it.
// A chapter opens on its unlock goal or the moment any of its quests
// completes, in any order.
//
// Every member gets the team's book in the join message and a `quests`
// message whenever it changes (open: false unless it's a reply to them).
// Each player's copy also carries what they have seen (`seen`), so the book
// can mark chapters with something new for them; that is per player and
// saved with the player. Nothing here sends notices: the book and the "!"
// over the Wise Monkey are the only signs. The book opens by right clicking
// the team's Wise Monkey.
import { S2C } from '../shared/protocol.js';
import { TICK_RATE } from '../shared/config.js';
import { CHAPTERS, QUESTS, questById, chapterById, goalMet, goalCount, chapterOpen, unlockGoal, rewardWaiting } from '../shared/quests.js';
import { Inventory } from './inventory.js';
import { NPC_KIND } from '../shared/npcs.js';

export const ANCIENT_KINDS = [NPC_KIND.ANCIENT_WATER_MONKEY, NPC_KIND.ANCIENT_LIGHTNING_MONKEY, NPC_KIND.ANCIENT_FIRE_MONKEY,
  NPC_KIND.ANCIENT_ICE_MONKEY];

export class QuestBook {
  constructor(game) {
    this.game = game;
    // team -> { unlocked: Set, completed: Set, claimed: Set }
    this.teams = new Map();
  }

  of(team) {
    if (!this.teams.has(team)) this.teams.set(team, { unlocked: new Set(), completed: new Set(), claimed: new Set() });
    return this.teams.get(team);
  }

  // What a player has looked at: { chapters: Set, quests: Set }.
  seenOf(player) {
    return player.questSeen ??= { chapters: new Set(), quests: new Set() };
  }

  // Completes quests and opens chapters from the team's progress.
  refresh(team) {
    const book = this.of(team), progress = this.game.teamProgress.of(team);
    // Every Ancient Monkey this world has, met (older saves included).
    const [met, total] = this.ancients(team);
    if (total && met === total) this.game.teamProgress.discover(team, 'meet:allAncients');
    for (const quest of QUESTS) if (!book.completed.has(quest.id) && goalMet(quest.goal, progress)) book.completed.add(quest.id);
    for (const chapter of CHAPTERS) {
      if (!chapter.unlock || book.unlocked.has(chapter.id)) continue;
      if (goalMet(unlockGoal(chapter), progress) || QUESTS.some((q) => q.chapter === chapter.id && book.completed.has(q.id))) book.unlocked.add(chapter.id);
    }
  }

  // Once a second: bring every team's book up to date and send it to
  // members whose copy changed.
  update() {
    for (const team of this.game.occupiedTeams ?? []) { this.refresh(team); this.sync(team); }
  }

  // Ancient Monkeys this team has met, of those in this world.
  ancients(team) {
    const present = ANCIENT_KINDS.filter((kind) => [...this.game.npcs.values()].some((n) => n.npc === kind));
    const events = this.game.teamProgress.of(team).events;
    return [present.filter((kind) => events.has(`meet:${kind}`)).length, present.length];
  }

  // The team's book as a `quests` message for one of its players.
  state(team, player = null) {
    const book = this.of(team), progress = this.game.teamProgress.of(team);
    const counts = {};
    for (const quest of QUESTS) {
      const c = quest.counter === 'ancients' ? this.ancients(team) : goalCount(quest.goal, progress);
      if (c) counts[quest.id] = c;
    }
    const r = this.game.merchants?.record(team);
    const depot = r?.depot ? { placed: true, x: r.depot.x, y: r.depot.y, z: r.depot.z, present: r.phase === 'docked' } : { placed: false };
    const seen = player ? this.seenOf(player) : { chapters: new Set(), quests: new Set() };
    return { type: S2C.QUESTS, open: false, unlocked: [...book.unlocked], completed: [...book.completed], claimed: [...book.claimed],
      revealed: QUESTS.filter((q) => q.hidden && goalMet(q.reveal, progress)).map((q) => q.id), counts, depot,
      seen: { chapters: [...seen.chapters], quests: [...seen.quests] } };
  }

  // A reply to one player: opens their book, with an optional message.
  view(player, message = null) {
    return { ...this.state(player.team, player), open: true, ...(message ? { message } : {}) };
  }

  open(player) {
    this.refresh(player.team);
    player.questViewing = true;
    this.send(player, this.view(player));
  }

  // Sends a player a message from the book, remembering it so sync only
  // sends again when something changed.
  send(player, msg) {
    player.questSent = JSON.stringify({ ...msg, open: false, message: undefined });
    this.game.send(player, msg);
  }

  // Sends every connected member their copy of the team's book if it changed
  // since the last one they got (or always, with force).
  sync(team, force = false) {
    for (const p of this.game.players.values()) {
      if (p.team !== team || !p.connected) continue;
      const msg = this.state(team, p), text = JSON.stringify({ ...msg, message: undefined });
      if (!force && text === p.questSent) continue;
      p.questSent = text;
      this.game.send(p, msg);
    }
  }

  // Near enough to the team's Wise Monkey to use the book's buttons.
  nearWiseMonkey(player) {
    for (const npc of this.game.npcs.values()) {
      if (npc.npc !== NPC_KIND.WISE_MONKEY || npc.team !== player.team || npc.dead) continue;
      if (Math.hypot(npc.state.x - player.state.x, npc.state.y - player.state.y, npc.state.z - player.state.z) <= 12) return true;
    }
    return false;
  }

  action(player, msg) {
    if (player.dead) return;
    if (msg.action === 'close') { player.questViewing = false; return; }
    if (!player.questViewing) return;
    if (msg.action === 'seen') { this.markSeen(player, msg.chapter); return; }
    if (!this.nearWiseMonkey(player)) { this.send(player, this.view(player, 'Stand by your Ancient Wise Monkey to do that.')); return; }
    if (msg.action === 'claim') this.claim(player, msg.quest);
    else if (msg.action === 'requestDepot') {
      const error = this.game.merchants.requestDepot(player);
      this.send(player, this.view(player, error ?? 'Here is a Merchant Depot. Place it on your island\'s far edge, with open sky in front.'));
      this.sync(player.team);
    }
  }

  // The player looked at a chapter: it and its finished quests are no longer
  // new to them.
  markSeen(player, chapterId) {
    const chapter = chapterById.get(chapterId), book = this.of(player.team);
    if (!chapter || !chapterOpen(chapter, book.unlocked)) return;
    const seen = this.seenOf(player);
    seen.chapters.add(chapter.id);
    for (const q of QUESTS) if (q.chapter === chapter.id && book.completed.has(q.id)) seen.quests.add(q.id);
    this.sync(player.team);
  }

  // Claims a reward for the player's team. Messages are handled one at a
  // time and this runs start to finish without yielding, so the claimed
  // check and the mark can't be split by another member's claim: the
  // second claim (same tick or later) finds it claimed and gets nothing.
  // Prerequisites don't matter: a quest done out of order pays like any.
  claim(player, id) {
    const quest = questById.get(id), team = player.team, book = this.of(team);
    if (!quest?.reward || !book.completed.has(quest.id)) return false;
    if (!rewardWaiting(quest, book)) { this.send(player, this.view(player, 'Your team already claimed that reward.')); return false; }
    const trial = new Inventory(player.inventory.slots.length);
    trial.slots = player.inventory.slots.map((s) => s && { ...s });
    if (quest.reward.some(({ item, count }) => trial.add(item, count) > 0)) {
      this.send(player, this.view(player, 'Make room in your inventory first.')); return false;
    }
    book.claimed.add(quest.id);
    player.inventory.slots = trial.slots; player.inventoryDirty = true;
    // Everyone on the team sees it claimed now, not at the next update.
    this.send(player, this.view(player));
    this.sync(team);
    return true;
  }

  save() {
    return [...this.teams].map(([team, b]) => ({ team, unlocked: [...b.unlocked], completed: [...b.completed], claimed: [...b.claimed] }));
  }
  load(list) {
    for (const data of list ?? []) {
      const book = this.of(data.team);
      for (const id of data.unlocked ?? []) if (chapterById.has(id)) book.unlocked.add(id);
      for (const id of data.completed ?? []) if (questById.has(id)) book.completed.add(id);
      // Claims are always kept, so a reward can never be claimed twice.
      for (const id of data.claimed ?? []) if (questById.has(id)) book.claimed.add(id);
    }
  }
}

// A player's seen marks, for the save file, and back.
export function saveSeen(player) {
  const seen = player.questSeen;
  return seen ? { chapters: [...seen.chapters], quests: [...seen.quests] } : null;
}
export function loadSeen(player, data) {
  if (!data) return;
  player.questSeen = { chapters: new Set((data.chapters ?? []).filter((id) => chapterById.has(id))),
    quests: new Set((data.quests ?? []).filter((id) => questById.has(id))) };
}

export const QUEST_REFRESH_TICKS = TICK_RATE;
