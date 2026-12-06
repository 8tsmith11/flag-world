// Ancient Monkey screens (S2C.ANCIENT; server/ancients.js):
//   offer     talking to an unclaimed Ancient: duel it, or not now
//   duel      you're in its arena: the countdown over the crosshair
//   duelEnd   won (it kneels: right click it to claim it) or lost
//   controls  your team's claimed Ancient: turret or patrol, its points
//             (picked in the world like a working monkey's), breaking
//             blocks while defending, raids on an enemy team
// Picking points: the panel closes; left click a block adds a point, right
// click a picked one removes it, E (or Enter, or Esc) sends them and goes back.
import { C2S, TEAMS } from '/shared/protocol.js';
import { TICK_RATE } from '/shared/config.js';
import { ANCIENTS } from '/shared/ancients.js';

const MAX_POINTS = 8;
function el(tag, className, text = null) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}
function button(text, action, tip = null) {
  const b = el('button', '', text); b.type = 'button'; b.addEventListener('click', action);
  if (tip) b.dataset.tip = tip;
  return b;
}
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.z === b.z;

export class AncientScreen {
  constructor(conn) {
    this.conn = conn;
    this.open = false; this.picking = false; this.data = null; this.points = [];
    this.screen = el('div', 'screen hidden'); this.screen.id = 'ancient';
    this.panel = el('div', 'panel card ancient-panel');
    this.screen.append(this.panel);
    document.body.append(this.screen);
    this.countdown = el('div', 'ancient-countdown'); this.countdown.hidden = true;
    document.body.append(this.countdown);
    window.addEventListener('keydown', (e) => {
      if (this.open && !e.repeat && (e.code === 'Escape' || e.code === 'KeyE')) { e.preventDefault(); this.close(); }
    });
  }

  send(action, value) { this.conn.send({ type: C2S.ANCIENT_ACTION, id: this.data?.id, action, value }); }

  receive(msg) {
    if (msg.view === 'duel') { this.startCountdown(msg); return; }
    if (msg.view === 'duelEnd') {
      this.countdown.hidden = true; clearInterval(this.timer);
      this.onToast?.(msg.won ? `The ${msg.name} kneels to you.` : `The ${msg.name} wins.`);
      return;
    }
    if (this.picking) { this.data = msg; return; }
    this.data = msg;
    if (msg.view === 'offer') this.renderOffer(msg);
    else if (msg.view === 'controls') this.renderControls(msg);
    else return;
    if (!this.open) { this.open = true; this.onOpen?.(); }
  }

  renderOffer(d) {
    const a = ANCIENTS[d.kind];
    this.panel.replaceChildren();
    const title = el('h1', '', d.name); title.style.color = hex(a.color);
    this.panel.append(title, el('p', 'ancient-voice', '“Face me alone. Win, and I will fight for you.”'));
    const row = el('div', 'ancient-row');
    // Accepting closes the panel and takes the mouse straight back (the
    // click allows it), so the duel doesn't open on "click to resume".
    row.append(button('Fight', () => { this.send('duel'); this.close(true); }), button('Not now', () => this.close()));
    this.panel.append(row);
  }

  renderControls(d) {
    const a = ANCIENTS[d.kind];
    this.panel.replaceChildren();
    const title = el('h1', '', d.name); title.style.color = hex(a.color);
    const hp = el('div', 'ancient-hp'); const fill = el('i'); fill.style.width = `${d.hp / d.maxHp * 100}%`; fill.style.background = hex(a.color); hp.append(fill);
    const said = d.message ?? (d.raid ? `“I am raiding the ${TEAMS[d.raid.team]?.name ?? ''} team.”` : '');
    this.panel.append(title, hp, el('p', 'ancient-message', said));
    const modes = el('div', 'ancient-row');
    for (const [mode, label] of [['turret', 'Hold my post'], ['patrol', 'Walk my rounds']]) {
      const b = button(label, () => this.send('mode', mode)); b.classList.toggle('selected', d.mode === mode); modes.append(b);
    }
    this.panel.append(el('h2', '', 'How should I guard?'), modes);
    const pts = el('div', 'ancient-row');
    pts.append(el('span', 'ancient-note', d.points.length ? `${d.points.length} post${d.points.length === 1 ? '' : 's'}` : 'By your keep'),
      button(d.points.length ? 'Move my posts' : 'Choose my posts', () => this.pick()),
      button('Clear', () => this.send('points', [])));
    this.panel.append(pts);
    const toggle = el('label', 'ancient-toggle');
    const box = el('input'); box.type = 'checkbox'; box.checked = d.destroy; box.onchange = () => this.send('destroy', box.checked);
    toggle.append(box, document.createTextNode(' Break through walls when I guard'));
    this.panel.append(toggle);
    this.panel.append(el('h2', '', 'Whom shall I raid?'));
    const raids = el('div', 'ancient-row');
    if (d.cooldown > 0) raids.append(el('span', 'ancient-note', `“I need rest.” (${Math.ceil(d.cooldown / 60)} min)`));
    for (const team of d.teams) {
      const b = button(TEAMS[team]?.name ?? 'Team', () => this.send('raid', team));
      b.disabled = d.cooldown > 0 || !!d.raid;
      b.style.borderColor = hex(TEAMS[team]?.color ?? 0xffffff);
      raids.append(b);
    }
    this.panel.append(raids);
    const close = el('div', 'ancient-row'); close.append(button('Close', () => this.close())); this.panel.append(close);
  }

  startCountdown(msg) {
    const fightAt = performance.now() + (msg.fightAt - msg.tick) / TICK_RATE * 1000;
    this.countdown.style.color = hex(ANCIENTS[msg.kind]?.glow ?? 0xffffff);
    this.countdown.hidden = false;
    clearInterval(this.timer);
    const tick = () => {
      const left = (fightAt - performance.now()) / 1000;
      if (left > 0) this.countdown.textContent = String(Math.ceil(left));
      else if (left > -1) this.countdown.textContent = 'Fight!';
      else { this.countdown.hidden = true; clearInterval(this.timer); }
    };
    tick(); this.timer = setInterval(tick, 100);
  }

  // ---- Picking points in the world ----
  pick() {
    this.points = [...(this.data?.points ?? [])];
    this.picking = true; this.open = false;
    this.onPick?.(this.prompt());
  }
  prompt() { return `Posts for the ${this.data?.name ?? 'Ancient'} (${this.points.length}/${MAX_POINTS}): left click to add · right click to remove · E when done`; }
  choose(p) {
    if (this.points.length >= MAX_POINTS || this.points.some((q) => same(q, p))) return;
    this.points.push({ x: p.x, y: p.y, z: p.z }); this.onPickChanged?.(this.prompt());
  }
  unchoose(p) { this.points = this.points.filter((q) => !same(q, p)); this.onPickChanged?.(this.prompt()); }
  finishPick() {
    if (!this.picking) return;
    this.picking = false;
    this.send('points', this.points);
    this.open = true; this.onOpen?.();
  }
  outlines() { return this.points.map((pos, i) => ({ pos, color: i === 0 ? 0xffd166 : 0x7fd1ff })); }

  close(relock = true) {
    const was = this.open || this.picking;
    this.open = false; this.picking = false;
    if (was) this.onClose?.(relock);
  }
}
