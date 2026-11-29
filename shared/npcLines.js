// What NPCs say, as data (see dialogue.js for voices).
//
// Wise Monkeys are calm sages. To their own team they share a saying: never
// a gameplay tip, a hint about the world or a reaction to the match (the
// quest book teaches; he only talks). Players of other teams get kind but
// distant `strangers` lines.
//
// Ancient Monkeys only make sounds: each response names a sound in
// MONKEY_SOUNDS (audio.js) and the subtitles describing it.

export const WISE_MONKEY_SAYINGS = [
  'The tallest tree was once a seed that did not hurry.',
  'Clouds never know where they are going, and yet they always arrive.',
  'Sit a while. The islands will still be floating when you return.',
  'A river does not argue with the stone. It goes around, and in time the stone is gone.',
  'The patient climber sees the same summit as the swift one, and more of the mountain.',
  'Roots hold the island together. Nobody thanks them, and they do not ask.',
  'Even the night is only the day, resting.',
  'A full basket is heavy and an empty one is light. Both are baskets.',
  'Listen to the wind. It has been everywhere, and it boasts of none of it.',
  'The wise fruit falls when it is ripe, not when it is shaken.',
  'You cannot hold water by squeezing it.',
  'Every path was once just grass that someone decided to cross.',
  'The sky is very large, and you are very small. Is that not a comfort?',
  'Rest is not the opposite of work. It is the other half of it.',
  'A stone sinks, a leaf floats. Neither is wrong.',
  'The moon does not hurry to be full.',
];

export const WISE_MONKEY_STRANGERS = [
  'You are not of my island, traveler, but the shade is free.',
  'Peace to you, stranger. Your own elder waits for you at home.',
  'Walk gently here. These roots are not yours, but they do not mind you.',
  'Ah, a visitor. Go well, and go home.',
];

export const ANCIENT_MONKEY_RESPONSES = [
  { sound: 'grunt', lines: ['*a deep, rumbling grunt*', '*a low grunt*'] },
  { sound: 'huff', lines: ['*a heavy huff*', '*a snort through wide nostrils*'] },
  { sound: 'rumble', lines: ['*a long rumble, deep in its chest*'] },
];
