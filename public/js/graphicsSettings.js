// Graphics settings, remembered per browser: the detailed view distance, how
// far the low-detail far terrain (LOD) reaches and the render resolution
// (pixel ratio). Presets bundle the three. On first launch ("Auto") the game
// measures the frame rate once the world has loaded and steps the preset down
// (or up) until it runs smoothly, then remembers the result. There are no
// dynamic shadows to scale: lighting is baked into the chunk meshes.
import { VIEW_DISTANCE, VIEW_DISTANCE_MIN, VIEW_DISTANCE_MAX, GRAPHICS as G } from '/shared/config.js';

const KEY = 'flagWorld.graphics', OLD_VIEW_KEY = 'flagWorld.viewDistance';
const ORDER = ['low', 'medium', 'high', 'ultra'];
const LABELS = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra', custom: 'Custom' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') return saved;
    // An older remembered view distance becomes a custom setting.
    const view = Number(localStorage.getItem(OLD_VIEW_KEY));
    if (view >= VIEW_DISTANCE_MIN && view <= VIEW_DISTANCE_MAX)
      return { preset: 'custom', viewDistance: view, lodDistance: G.presets.high.lodDistance, pixelRatio: G.presets.high.pixelRatio };
  } catch {
    // Storage unavailable: defaults.
  }
  return null;
}

export class GraphicsSettings {
  constructor(renderer, onChange) {
    this.renderer = renderer; this.onChange = onChange;
    const saved = load();
    // preset: what the menu shows; level: the preset in effect for auto.
    this.preset = saved?.preset in LABELS ? saved.preset : 'auto';
    this.level = ORDER.includes(saved?.level) ? saved.level : G.autoStart;
    const base = this.preset === 'custom' ? saved : G.presets[this.preset === 'auto' ? this.level : this.preset];
    this.viewDistance = clamp(Number(base?.viewDistance) || VIEW_DISTANCE, VIEW_DISTANCE_MIN, VIEW_DISTANCE_MAX);
    this.lodDistance = clamp(Number(base?.lodDistance ?? G.presets.high.lodDistance), 0, G.lodMax);
    this.pixelRatio = clamp(Number(base?.pixelRatio) || 1, 0.5, 2);
    // Auto detection runs until it settles (saved.detected), once per browser.
    this.detecting = this.preset === 'auto' && !saved?.detected;
    this.sample = null; this.raised = false; this.lowered = false;
    this.applyPixelRatio();
  }

  applyPixelRatio() { this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatio)); }

  save(detected = !this.detecting) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ preset: this.preset, level: this.level, detected,
        viewDistance: this.viewDistance, lodDistance: this.lodDistance, pixelRatio: this.pixelRatio }));
    } catch {
      // Not remembered; still applies now.
    }
  }

  usePreset(name) {
    const p = G.presets[name];
    this.viewDistance = clamp(p.viewDistance, VIEW_DISTANCE_MIN, VIEW_DISTANCE_MAX);
    this.lodDistance = p.lodDistance; this.pixelRatio = p.pixelRatio;
    this.applyPixelRatio(); this.onChange(this); this.syncUI();
  }

  bindUI({ select, viewInput, viewValue, lodInput, lodValue }) {
    Object.assign(this, { select, viewInput, viewValue, lodInput, lodValue });
    for (const name of Object.keys(LABELS)) select.append(new Option(LABELS[name], name));
    viewInput.min = VIEW_DISTANCE_MIN; viewInput.max = VIEW_DISTANCE_MAX;
    lodInput.min = 0; lodInput.max = G.lodMax; lodInput.step = 64;
    select.addEventListener('change', () => {
      this.preset = select.value;
      if (this.preset === 'auto') { this.detecting = true; this.raised = false; this.lowered = false; this.sample = null; this.usePreset(this.level); }
      else if (this.preset !== 'custom') { this.detecting = false; this.level = this.preset; this.usePreset(this.preset); }
      this.save();
    });
    const custom = () => {
      this.preset = 'custom'; this.detecting = false;
      this.viewDistance = Number(viewInput.value); this.lodDistance = Number(lodInput.value);
      this.onChange(this); this.syncUI(); this.save();
    };
    viewInput.addEventListener('input', custom);
    lodInput.addEventListener('input', custom);
    this.syncUI();
  }

  syncUI() {
    if (!this.select) return;
    this.select.value = this.preset;
    this.select.options[0].text = this.preset === 'auto' ? `Auto (${LABELS[this.level]}${this.detecting ? ', testing…' : ''})` : 'Auto';
    this.viewInput.value = this.viewDistance; this.viewValue.textContent = this.viewDistance;
    this.lodInput.value = this.lodDistance;
    this.lodValue.textContent = this.lodDistance > this.viewDistance ? `${this.lodDistance} blocks` : 'off';
  }

  // Called every frame. active: playing, with the page visible; ready: the
  // nearby chunks have finished building (their meshing would skew the test).
  frame(dt, active, ready) {
    if (!this.detecting) return;
    if (!active || !ready || dt > 0.5) { this.sample = null; return; }
    if (!this.sample) { this.sample = { wait: G.settleSeconds, time: 0, frames: 0 }; return; }
    const s = this.sample;
    if (s.wait > 0) { s.wait -= dt; return; }
    s.time += dt; s.frames++;
    if (s.time < G.measureSeconds) return;
    const fps = s.frames / s.time, at = ORDER.indexOf(this.level);
    this.sample = null;
    if (this.raised) {
      // Raised once: keep it only if it still runs well.
      if (fps < G.keepFps) this.level = ORDER[at - 1];
      this.finish(); return;
    }
    if (fps < G.lowFps && at > 0) { this.lowered = true; this.level = ORDER[at - 1]; this.usePreset(this.level); this.save(false); return; }
    if (fps >= G.highFps && at < ORDER.length - 1 && !this.lowered) { this.raised = true; this.level = ORDER[at + 1]; this.usePreset(this.level); this.save(false); return; }
    this.finish();
  }

  finish() {
    this.detecting = false;
    this.usePreset(this.level);
    this.save(true);
    console.info(`Graphics: auto picked ${LABELS[this.level]}`);
  }
}
