// Each Ancient Monkey's duel song (shared/ancients.js `music`), playing while
// the camera is in its arena and fading in and out like the Dragon Lord's.
import { ANCIENTS } from '/shared/ancients.js';

const FADE = 1.5, GAIN = 0.7;

export class AncientMusic {
  constructor(settings) {
    this.settings = settings;
    this.tracks = new Map();
    this.kind = null; this.level = 0; this.playing = null;
    settings.subscribe(() => this.applyVolume());
  }
  track(kind) {
    if (!this.tracks.has(kind)) {
      const audio = new Audio(ANCIENTS[kind].music);
      audio.loop = true; audio.preload = 'none'; audio.volume = 0;
      this.tracks.set(kind, audio);
    }
    return this.tracks.get(kind);
  }
  // The arena the camera is in (an Ancient kind), or null.
  setArena(kind) {
    if (kind === this.kind) return;
    this.kind = kind;
    if (kind && this.playing !== kind) {
      if (this.playing) this.track(this.playing).pause();
      this.playing = kind; this.level = 0;
      const audio = this.track(kind); audio.currentTime = 0; audio.play().catch(() => {});
    }
  }
  update(dt) {
    if (!this.playing) return;
    this.level += ((this.kind ? 1 : 0) - this.level) * Math.min(1, dt / FADE * 3);
    if (!this.kind && this.level < 0.002) { this.track(this.playing).pause(); this.playing = null; return; }
    this.applyVolume();
  }
  applyVolume() {
    if (!this.playing) return;
    const v = this.settings.volumes.master * this.settings.volumes.music;
    this.track(this.playing).volume = Math.min(1, v * GAIN * this.level);
  }
  stop() { for (const audio of this.tracks.values()) audio.pause(); this.playing = null; this.kind = null; this.level = 0; }
}
