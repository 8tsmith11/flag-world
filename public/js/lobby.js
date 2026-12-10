// Pregame screens: the lobby (name, color, ready, host start) and the
// "match in progress" screen shown to players who connect after the start.

import { enterFullscreen } from './fullscreen.js';
import { C2S, TEAMS } from '/shared/protocol.js';
import { WORLD_SIZES } from '/shared/worldSizes.js';
import { CORE_CHOICES } from '/shared/cores/index.js';

const NAME_KEY = 'flagWorld.name';

// The last name this browser used, so a refresh rejoins as the same player.
export function loadName() {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Storage unavailable (private mode etc.); reconnecting by name just won't be automatic.
  }
}

function cssColor(color) {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function playerRow(name, color, tag, status, statusClass) {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = cssColor(color);
  const label = document.createElement('span');
  label.className = 'name';
  label.textContent = name;
  li.append(dot, label);
  if (tag) {
    const t = document.createElement('span');
    t.className = 'tag';
    t.textContent = tag;
    li.append(t);
  }
  const s = document.createElement('span');
  s.className = `status ${statusClass}`;
  s.textContent = status;
  li.append(s);
  return li;
}

export class LobbyScreen {
  constructor(conn) {
    this.conn = conn;
    this.el = (id) => document.getElementById(id);
    this.nameInput = this.el('lobby-name');
    this.teamSelect = this.el('lobby-team');
    TEAMS.forEach((team, i) => this.teamSelect.add(new Option(team.name, String(i))));
    this.readyButton = this.el('lobby-ready');
    this.startButton = this.el('lobby-start');
    this.seedInput = this.el('lobby-seed');
    this.sizeSelect = this.el('lobby-size');
    this.coreSelect = this.el('lobby-core');
    this.saveSelect = this.el('lobby-save');
    this.saveSelect.addEventListener('change', () => {
      const loading = !!this.saveSelect.value;
      this.seedInput.disabled = this.sizeSelect.disabled = this.coreSelect.disabled = loading;
    });
    for (const [key, { label }] of Object.entries(WORLD_SIZES)) this.sizeSelect.add(new Option(label, key));
    for (const { id, label } of CORE_CHOICES) this.coreSelect.add(new Option(label, id));
    this.error = this.el('lobby-error');
    this.me = null;

    // Sent on blur / Enter rather than per keystroke, so the server only sees finished names.
    this.nameInput.addEventListener('change', () => {
      this.error.textContent = '';
      this.conn.send({ type: C2S.LOBBY_UPDATE, name: this.nameInput.value });
    });
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.nameInput.blur();
    });
    this.teamSelect.addEventListener('change', () => {
      this.conn.send({ type: C2S.LOBBY_UPDATE, team: Number(this.teamSelect.value) });
    });
    this.readyButton.addEventListener('click', async () => {
      if (this.me && !this.me.ready && !await enterFullscreen()) {this.showError('Use the button again to enter fullscreen.');return;}
      if (this.me) this.conn.send({ type: C2S.LOBBY_UPDATE, ready: !this.me.ready });
    });
    this.sizeSelect.addEventListener('change', () => {
      this.conn.send({ type: C2S.LOBBY_UPDATE, worldSize: this.sizeSelect.value });
    });
    this.coreSelect.addEventListener('change', () => {
      this.conn.send({ type: C2S.LOBBY_UPDATE, core: this.coreSelect.value });
    });
    this.startButton.addEventListener('click', async () => {
      if(!await enterFullscreen()){this.showError('Use the button again to enter fullscreen.');return;}
      this.startButton.disabled = true;
      this.onStart?.();
      this.conn.send({ type: C2S.START_MATCH, seed: this.seedInput.value, ...(this.saveSelect.value ? { save: this.saveSelect.value } : {}) });
    });
  }

  // msg: the server's LOBBY message.
  update(msg) {
    this.me = msg.players.find((p) => p.id === msg.you);
    const isHost = msg.hostId === msg.you;
    saveName(this.me.name);

    // Don't overwrite what the player is in the middle of typing or picking.
    if (document.activeElement !== this.nameInput) this.nameInput.value = this.me.name;
    if (document.activeElement !== this.teamSelect) this.teamSelect.value = String(this.me.team);
    this.readyButton.textContent = this.me.ready ? 'Unready' : 'Ready up';
    this.readyButton.classList.toggle('lobby-primary', !this.me.ready);

    const list = this.el('lobby-players');
    list.replaceChildren(...msg.players.map((p) => {
      const tags = [TEAMS[p.team]?.name, p.id === msg.hostId && 'host', p.id === msg.you && 'you'].filter(Boolean).join(', ');
      return playerRow(p.name, p.color, tags, p.ready ? 'Ready' : 'Not ready', p.ready ? 'ready' : 'waiting');
    }));

    const core = CORE_CHOICES.find((c) => c.id === msg.core)?.label ?? 'Random';
    this.el('lobby-world').textContent = `${WORLD_SIZES[msg.worldSize]?.label ?? msg.worldSize} · ${core}`;
    if (document.activeElement !== this.sizeSelect) this.sizeSelect.value = msg.worldSize;
    if (document.activeElement !== this.coreSelect && msg.core) this.coreSelect.value = msg.core;
    this.el('lobby-host').hidden = !isHost;
    // Saved matches the host can continue (newest first).
    if (isHost && msg.saves && document.activeElement !== this.saveSelect) {
      const chosen = this.saveSelect.value;
      this.saveSelect.replaceChildren(new Option('New world', ''), ...msg.saves.map(s => new Option(s.label, s.file)));
      this.saveSelect.value = msg.saves.some(s => s.file === chosen) ? chosen : '';
      this.seedInput.disabled = this.sizeSelect.disabled = this.coreSelect.disabled = !!this.saveSelect.value;
    }
    const allReady = msg.players.every((p) => p.ready);
    this.startButton.hidden = !isHost;
    this.startButton.disabled = !allReady;
    this.el('lobby-waiting').textContent = isHost
      ? (this.me.ready && !allReady ? 'Waiting for players to ready up.' : '')
      : (this.me.ready ? 'Waiting for the host to start.' : '');
  }

  showError(message) {
    this.error.textContent = message;
  }
}

export class MatchScreen {
  constructor(conn) {
    this.conn = conn;
    this.list = document.getElementById('match-players');
    this.error = document.getElementById('match-error');
  }

  // msg: the server's MATCH_IN_PROGRESS message.
  update(msg) {
    this.list.replaceChildren(...msg.players.map((p) => {
      const li = playerRow(p.name, p.color, '', p.connected ? 'Playing' : 'Disconnected',
        p.connected ? 'connected' : 'disconnected');
      if (!p.connected) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Reclaim';
        button.addEventListener('click', async () => {
          if(!await enterFullscreen()){this.error.textContent='Click Reclaim to enter fullscreen.';return;}
          this.error.textContent = '';
          saveName(p.name);
          this.conn.send({ type: C2S.RECLAIM, name: p.name });
        });
        li.append(button);
      }
      return li;
    }));
  }

  showError(message) {
    this.error.textContent = message;
  }
}
