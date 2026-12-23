import { collectDrawerItems, type DrawerItemData, drawerDisabledReasonText } from '@app/app/ui/plugin-drawer-helpers';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';

export interface WheelTool {
  /** Bottom icon id, the same id the plugin drawer opens. */
  id: string;
  label: string;
  icon: string;
  /** Why the tool cannot be used now; empty when it can. */
  reason: string;
}

interface WheelCategory {
  id: string;
  label: string;
  tools: WheelTool[];
}

export const WHEEL_SLOTS = 8;
const AIM_THRESHOLD = 0.5;
/** Extra angle past a slot's edge before the aim moves to the next slot, so a shaky thumb does not flip between two. */
const EDGE_HOLD = 0.14;
const TURN = Math.PI * 2;

// Slot order never changes: position is what the player learns. Conjunctions share the Events slot.
const CATEGORIES: { id: string; label: string; modes: MenuMode[] }[] = [
  { id: 'favorites', label: 'Favorites', modes: [] },
  { id: 'catalog', label: 'Catalog', modes: [MenuMode.CATALOG] },
  { id: 'sensors', label: 'Sensors', modes: [MenuMode.SENSORS] },
  { id: 'analysis', label: 'Analysis', modes: [MenuMode.ANALYSIS] },
  { id: 'events', label: 'Events', modes: [MenuMode.EVENTS, MenuMode.CONJUNCTIONS] },
  { id: 'display', label: 'Display', modes: [MenuMode.DISPLAY] },
  { id: 'create', label: 'Create', modes: [MenuMode.CREATE] },
  { id: 'tools', label: 'Tools', modes: [MenuMode.TOOLS] },
];

/** Slot under a stick, 0 at the top and clockwise, or -1 while the stick is near its center. */
export function wheelSlot(x: number, y: number, current = -1): number {
  if (Math.hypot(x, y) < AIM_THRESHOLD) {
    return -1;
  }
  const angle = (Math.atan2(x, -y) + TURN) % TURN;
  const width = TURN / WHEEL_SLOTS;

  if (current >= 0) {
    const offset = Math.abs(((angle - current * width + TURN + Math.PI) % TURN) - Math.PI);

    if (offset <= width / 2 + EDGE_HOLD) {
      return current;
    }
  }

  return Math.round(angle / width) % WHEEL_SLOTS;
}

const reason_ = (item: DrawerItemData): string => {
  if (item.isDisabled) {
    return drawerDisabledReasonText(item.id) || 'Not available right now';
  }

  return PluginRegistry.plugins.find((plugin) => plugin.bottomIconElementName === item.id)?.isGateOpen() === false ? 'Sign in to use this' : '';
};

const toTool_ = (item: DrawerItemData): WheelTool => ({
  id: item.id,
  label: item.label.replace(/\s+/gu, ' ').trim(),
  icon: item.imgSrc,
  reason: reason_(item),
});

export function wheelCategories(): WheelCategory[] {
  const groups = collectDrawerItems().menuGroups;
  const all = Object.values(groups).flatMap((group) => group.items);
  // Pro draws the player's favorites into the drawer; read the same rows.
  const favorites = Array.from(document.querySelectorAll<HTMLElement>('#plugin-drawer [data-favorite-plugin-id]'), (row) => row.dataset.favoritePluginId);

  return CATEGORIES.map(({ id, label, modes }) => {
    const items =
      id === 'favorites'
        ? favorites.flatMap((favorite) => all.find((item) => item.id === favorite) ?? [])
        : modes.flatMap((mode) => [...(groups[`mode-${mode}`]?.items ?? [])].sort((a, b) => a.order - b.order));

    return { id, label, tools: items.map(toTool_) };
  });
}

interface WheelActions {
  choose: (tool: WheelTool) => void;
  more: (label: string, tools: WheelTool[]) => void;
  closed: () => void;
}

/** Two rings side by side: the left stick picks a category while the right stick picks a tool in it. */
export class ControllerWheel {
  private root_?: HTMLElement;
  private categories_: WheelCategory[] = [];
  private category_ = 2;
  private tool_ = -1;
  private isOpen_ = false;
  private isHeld_ = true;

  constructor(private readonly actions_: WheelActions) {}

  get isOpen(): boolean {
    return this.isOpen_;
  }

  /** @param isHeld true when letting go of LB will open the aimed tool. */
  open(parent: HTMLElement, isHeld: boolean): void {
    this.root_ ??= this.build_(parent);
    this.categories_ = wheelCategories();
    this.tool_ = -1;
    this.isHeld_ = isHeld;
    this.isOpen_ = true;
    this.root_.hidden = false;
    this.render_();
  }

  close(): void {
    if (!this.isOpen_) {
      return;
    }
    this.isOpen_ = false;
    this.root_!.hidden = true;
    this.actions_.closed();
  }

  /** Both sticks, every frame. A centered stick keeps its last aim. */
  aim(lx: number, ly: number, rx: number, ry: number): void {
    const category = wheelSlot(lx, ly, this.category_);
    const isNewCategory = category >= 0 && category !== this.category_;

    if (isNewCategory) {
      this.category_ = category;
      this.tool_ = -1;
    }
    const tool = wheelSlot(rx, ry, this.tool_);
    const isNewTool = tool >= 0 && tool !== this.tool_ && tool < this.slots_().length;

    if (isNewTool) {
      this.tool_ = tool;
    }
    if (isNewCategory || isNewTool) {
      this.render_();
    }
  }

  press(key: number): void {
    if (key === 0) {
      this.commit();
    } else if (key === 1) {
      this.close();
    } else if (key === 14 || key === 15) {
      this.category_ = (this.category_ + (key === 14 ? -1 : 1) + WHEEL_SLOTS) % WHEEL_SLOTS;
      this.tool_ = -1;
      this.render_();
    } else if (key === 12 || key === 13) {
      const size = this.slots_().length;

      if (size) {
        const first = key === 12 ? size - 1 : 0;

        this.tool_ = this.tool_ < 0 ? first : (this.tool_ + (key === 12 ? -1 : 1) + size) % size;
        this.render_();
      }
    }
  }

  /** Open the aimed tool, or just close when nothing is aimed. */
  commit(): void {
    const category = this.categories_[this.category_];
    const slot = this.slots_()[this.tool_];

    this.close();
    if (slot === 'more') {
      this.actions_.more(category.label, category.tools);
    } else if (slot) {
      this.actions_.choose(slot);
    }
  }

  private slots_(): (WheelTool | 'more')[] {
    const tools = this.categories_[this.category_]?.tools ?? [];

    return tools.length > WHEEL_SLOTS ? [...tools.slice(0, WHEEL_SLOTS - 1), 'more'] : tools;
  }

  private build_(parent: HTMLElement): HTMLElement {
    const root = document.createElement('div');

    root.className = 'gp-wheels';
    root.hidden = true;
    for (const name of ['categories', 'tools']) {
      const wheel = document.createElement('div');

      wheel.className = 'gp-wheel';
      wheel.dataset.wheel = name;
      wheel.innerHTML = '<div class="gp-hub"><b></b><span></span></div>';
      for (let i = WHEEL_SLOTS - 1; i >= 0; i--) {
        const slot = document.createElement('div');

        slot.className = 'gp-slot';
        slot.innerHTML = '<img alt=""><span></span>';
        slot.style.setProperty('--slot', String(i));
        wheel.prepend(slot);
      }
      root.append(wheel);
    }
    parent.append(root);

    return root;
  }

  private render_(): void {
    const category = this.categories_[this.category_];
    const slots = this.slots_();
    const slot = slots[this.tool_];
    const open = this.isHeld_ ? 'Release LB to open' : 'A to open';

    this.fill_('categories', this.category_, (i) => ({ label: this.categories_[i].label, isDim: !this.categories_[i].tools.length }), category.label, 'Left stick');
    let name = category.tools.length ? 'Choose a tool' : 'Nothing here yet';
    let note = category.tools.length ? 'Right stick' : '';

    if (category.id === 'favorites' && !category.tools.length) {
      note = 'Star tools in the desktop menu to add them';
    }
    if (slot === 'more') {
      name = 'More…';
      note = `All ${category.tools.length} tools. ${open}`;
    } else if (slot) {
      name = slot.label;
      note = slot.reason || open;
    }
    this.fill_(
      'tools',
      this.tool_,
      (i) => {
        const tool = slots[i];

        return tool === 'more' ? { label: 'More…' } : tool && { label: tool.label, icon: tool.icon, isDim: Boolean(tool.reason) };
      },
      name,
      note
    );
  }

  private fill_(wheel: string, selected: number, slotAt: (i: number) => { label: string; icon?: string; isDim?: boolean } | undefined, name: string, note: string): void {
    const root = this.root_!.querySelector<HTMLElement>(`[data-wheel="${wheel}"]`)!;

    root.querySelectorAll<HTMLElement>('.gp-slot').forEach((el, i) => {
      const slot = slotAt(i);
      const img = el.querySelector('img')!;

      el.classList.toggle('gp-empty', !slot);
      el.classList.toggle('gp-dim', Boolean(slot?.isDim));
      el.classList.toggle('gp-aimed', i === selected && Boolean(slot));
      el.querySelector('span')!.textContent = slot?.label ?? '';
      img.hidden = !slot?.icon;
      if (slot?.icon && img.getAttribute('src') !== slot.icon) {
        img.src = slot.icon;
      }
    });
    root.querySelector('.gp-hub b')!.textContent = name;
    root.querySelector('.gp-hub span')!.textContent = note;
  }
}
