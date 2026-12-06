// Hotbar HUD: one box per hotbar slot (inventory slots 0-8) with the item's
// icon and stack count, and the selected slot highlighted.

import { HOTBAR_SIZE } from '/shared/config.js';
import { getItemDef } from '/shared/items.js';
import { renderStack } from './itemIcon.js';

export class Hotbar {
  constructor(element) {
    this.slots = [];
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      element.append(slot);
      this.slots.push(slot);
    }
    this.stacks = [];
    this.received = false; // set by the first inventory
    this.nameLabel = document.createElement('div');
    this.nameLabel.className = 'selected-item-name';
    this.nameLabel.hidden = true;
    element.append(this.nameLabel);
    this.nameTimer = null;
    this.selected = -1;
  }

  // stacks: the inventory's slots (the first HOTBAR_SIZE are shown).
  // A different item arriving in the selected slot (a pickup into an empty
  // hand, crafting into it...) shows its name, as switching slots does; not
  // the first inventory, or a count change of the same item.
  setInventory(stacks) {
    const before = this.stacks?.[this.selected]?.item ?? null, after = stacks[this.selected]?.item ?? null;
    const shown = this.received && this.selected >= 0;
    this.received = true;
    this.stacks = stacks;
    this.slots.forEach((slot, i) => renderStack(slot, stacks[i]));
    if (shown && after !== null && after !== before) this.showName(after);
  }

  select(index) {
    if (index === this.selected) return;
    const hadSelection = this.selected >= 0;
    this.slots[this.selected]?.classList.remove('selected');
    this.slots[index].classList.add('selected');
    this.selected = index;
    const item = this.stacks?.[index]?.item;
    if (hadSelection && item != null) this.showName(item);
    else { clearTimeout(this.nameTimer); this.nameLabel.hidden = true; }
  }

  // The held item's name above the hotbar for a second.
  showName(item) {
    clearTimeout(this.nameTimer);
    this.nameLabel.textContent = getItemDef(item).name;
    this.nameLabel.hidden = false;
    this.nameTimer = setTimeout(() => { this.nameLabel.hidden = true; }, 1000);
  }
}
