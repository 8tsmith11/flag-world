// The Wise Monkey's quest book: open chapters in a sidebar (a "!" marks one
// with something new for you), the chapter's quests as a graph of icons
// joined by prerequisite lines, and the selected quest's details: done or
// not, its text and its reward (claimed once per team). Challenges are
// eight-sided gold nodes with their own emblems. The Merchant Depot button
// sits at the top.
//
// What shows comes from questStates (shared/quests.js): done and open quests
// can be read, the quests right after them show a grey title, and "???"
// stands in for anything a shown quest needs to connect back to. Locked
// chapters don't appear at all.
//
// All state comes from the server's `quests` messages (the team's book plus
// what this player has seen), never from local tracking. Looking at a
// chapter tells the server (`seen`), which clears its "!".
//
// The graph pans by dragging, WASD or the arrow keys and zooms with the
// mouse wheel. The mouse is free while the book is open, so none of those
// reach the game (input.js only listens while the pointer is locked).
import { C2S } from '/shared/protocol.js';
import { CHAPTERS, QUESTS, questById, chapterById, chapterOpen, questStates, rewardWaiting, chapterNews } from '/shared/quests.js';
import { getItemDef } from '/shared/items.js';
import { itemIcon } from './itemIcon.js';
import { emblemIcon } from './challengeEmblems.js';

const CELL = 120;
const EMPTY = () => ({ unlocked: new Set(), completed: new Set(), claimed: new Set(), revealed: new Set(), counts: {},
  depot: { placed: false }, seen: { chapters: new Set(), quests: new Set() } });

function el(tag, className, text = null) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}
const questIcon = (q) => q.emblem ? emblemIcon(q.emblem) : itemIcon(q.icon);

export class QuestScreen {
  constructor(conn) {
    this.conn = conn;
    this.open = false;
    this.chapter = CHAPTERS[0].id;
    this.selected = null;
    this.view = { x: 0, y: 0, zoom: 1 };
    this.state = EMPTY();
    this.keys = new Set();
    this.screen = el('div', 'screen hidden'); this.screen.id = 'quests';
    const panel = el('div', 'panel card quest-panel');
    const head = el('div', 'quest-head');
    head.append(el('h1', '', 'The Ancient Wise Monkey\'s Book'));
    this.depotBox = el('div', 'quest-depot');
    this.depotButton = el('button', '', 'Request a Merchant Depot'); this.depotButton.type = 'button';
    this.depotButton.title = 'One placed depot per team. Ask for another whenever none is placed.';
    this.depotButton.addEventListener('click', () => this.send('requestDepot'));
    this.depotStatus = el('span', 'quest-depot-status');
    this.depotBox.append(this.depotButton, this.depotStatus);
    const close = el('button', '', 'Close'); close.type = 'button'; close.addEventListener('click', () => this.close());
    head.append(this.depotBox, close);
    this.message = el('p', 'quest-message');
    const body = el('div', 'quest-body');
    this.sidebar = el('nav', 'quest-chapters');
    this.graph = el('div', 'quest-graph');
    this.world = el('div', 'quest-world');
    this.edges = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.edges.classList.add('quest-edges');
    this.world.append(this.edges);
    this.graph.append(this.world, el('div', 'quest-graph-hint', 'Drag, WASD or arrow keys to move · wheel to zoom'));
    this.details = el('aside', 'quest-details');
    body.append(this.sidebar, this.graph, this.details);
    panel.append(head, this.message, body);
    this.screen.append(panel);
    document.body.append(this.screen);
    this.screen.addEventListener('contextmenu', (e) => e.preventDefault());

    // Panning and zooming the graph.
    let drag = null;
    this.graph.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('.quest-node')) return;
      drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      this.view.x = drag.vx + e.clientX - drag.x; this.view.y = drag.vy + e.clientY - drag.y; this.applyView();
    });
    window.addEventListener('mouseup', () => { drag = null; });
    this.graph.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.graph.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
      const zoom = Math.min(2, Math.max(0.4, this.view.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      this.view.x = px - (px - this.view.x) * zoom / this.view.zoom;
      this.view.y = py - (py - this.view.y) * zoom / this.view.zoom;
      this.view.zoom = zoom; this.applyView();
    }, { passive: false });
    const PAN = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.code === 'Escape' || e.code === 'KeyE') { e.preventDefault(); this.close(); return; }
      if (PAN.includes(e.code)) { e.preventDefault(); e.stopPropagation(); this.keys.add(e.code); }
    }, true);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  send(action, extra = {}) { this.conn.send({ type: C2S.QUEST_ACTION, action, ...extra }); }

  // The team's book. `open` marks a reply to this player (opening the book
  // or answering a button); other updates (a teammate's claim, a new
  // completion) just refresh what's shown.
  receive(msg) {
    if (!msg) return;
    this.state = { unlocked: new Set(msg.unlocked ?? []), completed: new Set(msg.completed), claimed: new Set(msg.claimed),
      revealed: new Set(msg.revealed ?? []), counts: msg.counts ?? {}, depot: msg.depot ?? { placed: false },
      seen: { chapters: new Set(msg.seen?.chapters ?? []), quests: new Set(msg.seen?.quests ?? []) } };
    this.seenSent = null;
    if (msg.open) this.message.textContent = msg.message ?? '';
    if (msg.open && !this.open) { this.open = true; this.onOpen?.(); this.center(); }
    if (this.open) this.render();
    this.onNews?.(this.hasNews());
  }

  // Something new for this player: a chapter with a "!" or a reward waiting.
  hasNews() {
    return CHAPTERS.some((c) => chapterNews(c, this.state, this.state.seen)) || QUESTS.some((q) => rewardWaiting(q, this.state));
  }

  // Forget the book (a new match, or leaving it).
  reset() {
    this.close(false);
    this.state = EMPTY();
    this.chapter = CHAPTERS[0].id; this.selected = null;
    this.onNews?.(false);
  }

  // Per frame while open: keyboard panning.
  update(dt) {
    if (!this.open || !this.keys.size) return;
    const speed = 520 * dt, k = this.keys;
    this.view.x += ((k.has('KeyA') || k.has('ArrowLeft')) - (k.has('KeyD') || k.has('ArrowRight'))) * speed;
    this.view.y += ((k.has('KeyW') || k.has('ArrowUp')) - (k.has('KeyS') || k.has('ArrowDown'))) * speed;
    this.applyView();
  }

  states() { return questStates(this.chapter, this.state); }

  // Fits the chapter's shown quests in view (never zooming in past 1).
  center() {
    const states = this.states(), list = QUESTS.filter((q) => states.has(q.id)), rect = this.graph.getBoundingClientRect();
    this.centered = `${this.chapter}:${list.length}`;
    if (!list.length) return;
    const w = rect.width || 600, h = rect.height || 400;
    const minX = Math.min(...list.map((q) => q.x)), minY = Math.min(...list.map((q) => q.y));
    const maxX = Math.max(...list.map((q) => q.x)), maxY = Math.max(...list.map((q) => q.y));
    const spanX = (maxX - minX) * CELL + 180, spanY = (maxY - minY) * CELL + 200;
    this.view.zoom = Math.max(0.4, Math.min(1, w / spanX, h / spanY));
    this.view.x = w / 2 - (((minX + maxX) / 2) * CELL + 32) * this.view.zoom;
    this.view.y = h / 2 - (((minY + maxY) / 2) * CELL + 32) * this.view.zoom;
    this.applyView();
  }
  applyView() {
    this.world.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.zoom})`;
  }

  render() {
    // Sidebar: only open chapters, with a "!" for news.
    const shown = CHAPTERS.filter((c) => chapterOpen(c, this.state.unlocked));
    if (!shown.some((c) => c.id === this.chapter)) { this.chapter = CHAPTERS[0].id; this.selected = null; }
    this.sidebar.replaceChildren(...shown.map((c) => {
      const b = el('button', `quest-chapter${c.id === this.chapter ? ' selected' : ''}`); b.type = 'button';
      const icon = el('span', 'quest-chapter-icon'); icon.append(itemIcon(c.icon));
      b.append(icon, el('span', 'quest-chapter-name', c.name));
      if (chapterNews(c, this.state, this.state.seen)) b.append(el('span', 'quest-news', '!'));
      b.addEventListener('click', () => { this.chapter = c.id; this.selected = null; this.center(); this.render(); });
      return b;
    }));
    // Looking at a chapter with news clears it (once per update).
    const chapter = chapterById.get(this.chapter);
    if (chapterNews(chapter, this.state, this.state.seen) && this.seenSent !== this.chapter) {
      this.seenSent = this.chapter; this.send('seen', { chapter: this.chapter });
    }
    const states = this.states(), list = QUESTS.filter((q) => states.has(q.id));
    // Re-fit when what's shown grows while the book is open.
    if (this.centered !== `${this.chapter}:${list.length}`) this.center();
    if (this.selected && !['done', 'open'].includes(states.get(this.selected))) this.selected = null;
    // Lines, then nodes.
    const pos = (q) => ({ x: q.x * CELL + 32, y: q.y * CELL + 32 });
    const maxX = Math.max(0, ...list.map((q) => q.x)) + 1, maxY = Math.max(0, ...list.map((q) => q.y)) + 1;
    this.edges.setAttribute('width', maxX * CELL); this.edges.setAttribute('height', maxY * CELL);
    this.edges.replaceChildren();
    for (const node of [...this.world.querySelectorAll('.quest-node')]) node.remove();
    for (const q of list) for (const dep of q.deps ?? []) {
      if (!states.has(dep)) continue;
      const a = pos(questById.get(dep)), b = pos(q);
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      l.setAttribute('x1', a.x); l.setAttribute('y1', a.y); l.setAttribute('x2', b.x); l.setAttribute('y2', b.y);
      l.setAttribute('class', `dep${this.state.completed.has(dep) ? ' done' : ''}`);
      this.edges.append(l);
    }
    for (const q of list) {
      const s = states.get(q.id), p = pos(q), readable = s === 'done' || s === 'open';
      const node = el('button', `quest-node ${s}${q.challenge ? ' challenge' : ''}${this.selected === q.id ? ' selected' : ''}`); node.type = 'button';
      node.style.left = `${p.x - 28}px`; node.style.top = `${p.y - 28}px`;
      if (s === 'unknown') node.append(el('span', 'quest-unknown', '?'));
      else node.append(questIcon(q));
      if (s === 'done') node.append(el('span', 'quest-check', '✓'));
      if (rewardWaiting(q, this.state)) node.append(el('span', 'quest-gift', '🎁'));
      node.append(el('span', 'quest-node-label', s === 'unknown' ? '???' : q.title));
      if (readable) node.addEventListener('click', () => { this.selected = q.id; this.render(); });
      else node.disabled = true;
      this.world.append(node);
    }
    this.renderDetails(states);
    // Depot button state.
    const d = this.state.depot;
    this.depotStatus.textContent = d.placed ? `Your depot: ${d.x}, ${d.y}, ${d.z}${d.present ? ' · merchant docked' : ''}` : 'Your team has no depot placed';
    this.depotButton.disabled = !!d.placed;
  }

  renderDetails(states) {
    const chapter = chapterById.get(this.chapter), q = questById.get(this.selected);
    this.details.replaceChildren();
    if (!q) {
      this.details.append(el('h2', '', chapter.name), el('p', '', chapter.intro),
        el('p', 'hint', 'Select a quest to read it. ✓ marks what your team has done, 🎁 a reward waiting here. Grey quests come after one you haven\'t finished yet.'));
      return;
    }
    const s = states.get(q.id);
    const head = el('div', 'quest-details-head');
    const icon = el('span', 'quest-details-icon'); icon.append(questIcon(q));
    head.append(icon, el('h2', '', q.title));
    this.details.append(head);
    const tags = el('p', 'quest-tags');
    if (q.challenge) tags.append(el('span', 'quest-badge challenge', 'Challenge'));
    tags.append(el('span', `quest-badge ${s}`, s === 'done' ? '✓ Done' : 'Not done yet'));
    const counts = this.state.counts[q.id];
    if (counts && s !== 'done') tags.append(el('span', 'quest-count', `${counts[0]} / ${counts[1]}`));
    this.details.append(tags);
    for (const paragraph of q.text) this.details.append(el('p', 'quest-text', paragraph));
    if (q.reward) {
      const r = el('div', 'quest-reward');
      r.append(el('strong', '', 'Reward: '));
      for (const { item, count } of q.reward) {
        const def = getItemDef(item);
        const chip = el('span', 'quest-reward-item'); chip.append(itemIcon(item), el('span', '', `${count} ${def.name}${def.crate ? ' (random loot)' : ''}`));
        r.append(chip);
      }
      if (rewardWaiting(q, this.state)) {
        const claim = el('button', '', 'Claim'); claim.type = 'button';
        claim.addEventListener('click', () => this.send('claim', { quest: q.id }));
        r.append(claim);
      } else if (this.state.claimed.has(q.id)) r.append(el('span', 'hint', ' (claimed by your team)'));
      this.details.append(r);
    }
  }

  close(tell = true) {
    if (!this.open) return;
    this.open = false;
    this.keys.clear();
    if (tell) this.send('close');
    this.onClose?.();
  }
}
