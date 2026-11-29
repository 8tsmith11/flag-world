// Emblems for the quest book's challenges (shared/quests.js `emblem`): each
// challenge has its own drawing instead of an item icon, so challenges read
// as feats at a glance. Plain SVG on a 32×32 grid; no imports, so
// scripts/quest-check.js can check every challenge has one.

const svg = (body) => `<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

export const EMBLEMS = {
  // A pennant planted on a pedestal.
  flagRaider: svg(`<rect x="7" y="25" width="18" height="4" rx="1" fill="#d4af37"/>
    <rect x="10" y="4" width="2.5" height="22" fill="#e9e2cf"/>
    <path d="M12.5 5 L26 9.5 L12.5 14 Z" fill="#e2483d"/><path d="M12.5 5 L26 9.5 L12.5 9.5 Z" fill="#ff6a5c"/>`),
  // A sword through a dragon's horned head.
  dragonSlayer: svg(`<path d="M6 20 L10 9 L13 15 L16 11 L19 15 L22 9 L26 20 Q16 28 6 20 Z" fill="#7a2c2c"/>
    <circle cx="12" cy="18" r="1.6" fill="#ffd23a"/><circle cx="20" cy="18" r="1.6" fill="#ffd23a"/>
    <path d="M25 3 L28 6 L11 23 L9 21 Z" fill="#dfe6ee"/><rect x="5" y="21" width="7" height="2.5" rx="1" transform="rotate(-45 8.5 22.25)" fill="#d4af37"/>
    <rect x="4" y="25" width="4" height="3" rx="1" transform="rotate(-45 6 26.5)" fill="#6b4a2a"/>`),
  // A goblin's pointed-eared head behind a struck-through ring.
  goblinBane: svg(`<path d="M3 12 L10 14 L10 20 Z" fill="#4f8a3a"/><path d="M29 12 L22 14 L22 20 Z" fill="#4f8a3a"/>
    <ellipse cx="16" cy="17" rx="7.5" ry="8" fill="#6aab4c"/>
    <circle cx="13" cy="15.5" r="1.5" fill="#1d1d1d"/><circle cx="19" cy="15.5" r="1.5" fill="#1d1d1d"/>
    <path d="M12.5 21 Q16 19 19.5 21" stroke="#1d1d1d" stroke-width="1.4" fill="none"/>
    <circle cx="16" cy="16" r="13" stroke="#e2483d" stroke-width="2.5" fill="none"/>
    <path d="M7 7 L25 25" stroke="#e2483d" stroke-width="2.5"/>`),
  // A hook on a long line, sunk into the swirling dark.
  deepWaters: svg(`<circle cx="16" cy="22" r="9" fill="#241a3d"/>
    <path d="M9 22 Q16 15 23 22 Q16 28 11 24" stroke="#8b6ad6" stroke-width="1.6" fill="none"/>
    <path d="M16 2 L16 18" stroke="#e9e2cf" stroke-width="1.4"/>
    <path d="M16 18 L16 23 Q16 27 19.5 26 Q22 25 21 22" stroke="#dfe6ee" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M21 22 L22.5 20.5" stroke="#dfe6ee" stroke-width="2" stroke-linecap="round"/>`),
  // A crowned stack of gold coins.
  merchantPrince: svg(`<ellipse cx="16" cy="26" rx="9" ry="3" fill="#a8801c"/><rect x="7" y="20" width="18" height="6" fill="#d4af37"/>
    <ellipse cx="16" cy="20" rx="9" ry="3" fill="#ffd23a"/><rect x="7" y="15" width="18" height="5" fill="#d4af37"/>
    <ellipse cx="16" cy="15" rx="9" ry="3" fill="#ffe27a"/>
    <path d="M9 11 L9 4 L12.5 8 L16 3 L19.5 8 L23 4 L23 11 Z" fill="#b67ad6"/>
    <circle cx="16" cy="7" r="1.2" fill="#ffd23a"/>`),
  // A cog with a hammer across it.
  assemblyLine: svg(`<g fill="#8f9aa6"><circle cx="16" cy="16" r="8"/>
    ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="14" y="3" width="4" height="6" rx="1" transform="rotate(${a} 16 16)"/>`).join('')}</g>
    <circle cx="16" cy="16" r="3.5" fill="#2b323b"/>
    <rect x="15" y="9" width="3" height="19" rx="1" transform="rotate(40 16.5 18.5)" fill="#8a5a32"/>
    <rect x="10" y="4" width="11" height="5" rx="1" transform="rotate(40 15.5 6.5)" fill="#d6dde4"/>`),
};

// The emblem as a DOM element the size of an item icon.
export function emblemIcon(id) {
  const span = document.createElement('span');
  span.className = 'icon emblem';
  span.innerHTML = EMBLEMS[id] ?? '';
  return span;
}
