// `node scripts/npc-lines-check.js`: every NPC line is short (at most two
// sentences), Ancient Monkey sounds exist, and a Wise Monkey shares sayings
// with his own team and only polite lines with strangers, never repeating
// the same line twice in a row to one player.

import { WISE_MONKEY_SAYINGS, WISE_MONKEY_STRANGERS, ANCIENT_MONKEY_RESPONSES } from '../shared/npcLines.js';
import { MONKEY_SOUNDS } from '../shared/audio.js';
import { npcLine } from '../server/npcs.js';

const problems = [];
const lines = (name, list) => {
  if (!list?.length) problems.push(`${name}: no lines`);
  for (const line of list ?? []) {
    if ((line.match(/[.!?](\s|$)/g) ?? []).length > 2) problems.push(`${name}: more than two sentences: ${line}`);
  }
};
lines('sayings', WISE_MONKEY_SAYINGS);
lines('strangers', WISE_MONKEY_STRANGERS);
for (const response of ANCIENT_MONKEY_RESPONSES) {
  if (!MONKEY_SOUNDS[response.sound]) problems.push(`ancient response: unknown sound ${response.sound}`);
  lines(`ancient ${response.sound}`, response.lines);
}

const monkey = { team: 0, def: { dialogue: 'wiseMonkey' }, lastLines: new Map() };
const own = { id: 1, team: 0 }, stranger = { id: 2, team: 1 };
let last = null;
for (let i = 0; i < 50; i++) {
  const { text } = npcLine(monkey, own);
  if (!WISE_MONKEY_SAYINGS.includes(text)) problems.push(`own team heard a non-saying: ${text}`);
  if (text === last) problems.push(`repeated a line: ${text}`);
  last = text;
  const other = npcLine(monkey, stranger).text;
  if (!WISE_MONKEY_STRANGERS.includes(other)) problems.push(`a stranger heard: ${other}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`OK: ${WISE_MONKEY_SAYINGS.length} sayings and ${WISE_MONKEY_STRANGERS.length} stranger lines`);
