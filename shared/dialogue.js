// Spoken dialogue, shared by every NPC: voices, subtitle timing, and the
// conditions and line choice used by the server (lines are in npcLines.js).
//
// A voice is how a speaker is heard:
//   'speech' - the line is spoken with the browser's speech synthesis
//              (pitch, rate and preferred voice names), and subtitled
//   'sound'  - one of the named sounds (MONKEY_SOUNDS in audio.js) plays at
//              the speaker, with a short description as the subtitle

import { DIALOGUE } from './config.js';

export const VOICES = {
  wiseMonkey: {
    mode: 'speech', ...DIALOGUE.voices.wiseMonkey,
    // First name found wins; otherwise any English voice, then the default.
    preferred: ['Daniel', 'Google UK English Male', 'Microsoft George', 'Microsoft David', 'Alex', 'Fred', 'Male'],
  },
  ancientMonkey: { mode: 'sound' },
  merchant: { mode: 'speech', pitch: 1.25, rate: 1.05,
    preferred: ['Google UK English Male', 'Daniel', 'Microsoft Ryan', 'Alex', 'Male'] },
};

// Seconds a subtitle stays up before it fades.
export function subtitleSeconds(text, sound = false) {
  if (sound) return DIALOGUE.soundSubtitle;
  return Math.min(DIALOGUE.subtitleMax,
    Math.max(DIALOGUE.subtitleMin, DIALOGUE.subtitleBase + text.length * DIALOGUE.subtitlePerChar));
}

// What a team has done, as the server tracks it (server/teamProgress.js).
export function emptyProgress() {
  return { obtained: new Set(), crafted: new Set(), placed: new Set(), events: new Map() };
}

// A random variant, avoiding `last` when there is a choice.
export function chooseLine(lines, random = Math.random, last = null) {
  const pool = lines.length > 1 ? lines.filter((line) => line !== last) : lines;
  return pool[Math.floor(random() * pool.length)];
}
