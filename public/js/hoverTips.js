// Hover descriptions: any element with a data-tip attribute shows its text in
// one floating popup on the page itself (fixed position, over everything), so
// a scrolling panel can't cut it off. It follows the pointer and stays on
// screen. Item slots have their own richer tooltip (itemIcon.js).
let popup = null, owner = null;

function place(event) {
  const bounds = popup.getBoundingClientRect();
  let left = event.clientX + 14, top = event.clientY + 16;
  if (left + bounds.width > window.innerWidth - 8) left = event.clientX - bounds.width - 10;
  if (top + bounds.height > window.innerHeight - 8) top = event.clientY - bounds.height - 10;
  popup.style.left = `${Math.max(8, left)}px`;
  popup.style.top = `${Math.max(8, top)}px`;
}

function update(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-tip]') : null;
  if (!target || !target.dataset.tip) { owner = null; if (popup) popup.hidden = true; return; }
  if (!popup) {
    popup = document.createElement('div');
    popup.className = 'item-tooltip hover-tip';
    document.body.append(popup);
  }
  if (target !== owner || popup.textContent !== target.dataset.tip) {
    owner = target;
    popup.textContent = target.dataset.tip;
  }
  popup.hidden = false;
  place(event);
}

document.addEventListener('pointerover', update);
document.addEventListener('pointermove', (event) => { if (owner) update(event); });
document.addEventListener('pointerleave', () => { owner = null; if (popup) popup.hidden = true; });
// A panel closing under the pointer (or a pointer lock) mustn't leave it up.
document.addEventListener('pointerdown', () => { owner = null; if (popup) popup.hidden = true; });
