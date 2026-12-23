import type { DemoCategory, DemoItem } from './controller-demo';
import { type PadKind, type Prompt, renderPrompts } from './controller-glyphs';

export const WHEEL_SLOTS = 8;
const AIM_THRESHOLD = 0.5;
/** Extra angle past a slot's edge before the aim moves to the next slot, so a shaky thumb does not flip between two. */
const EDGE_HOLD = 0.14;
const TURN = Math.PI * 2;
/** Ring size, in the wheel's own units (the SVG viewBox and the CSS em). */
const RADIUS = 13;
const HOLE = 5.2;

/** One slice of the ring between two radii, centered on its slot's direction. */
function slicePath(slot: number, inner: number, outer: number): string {
  const [from, to] = [slot - 0.5, slot + 0.5].map((edge) => (edge * TURN) / WHEEL_SLOTS);
  const at = (angle: number, radius: number) => `${(Math.sin(angle) * radius).toFixed(3)} ${(-Math.cos(angle) * radius).toFixed(3)}`;

  return `M${at(from, outer)}A${outer} ${outer} 0 0 1 ${at(to, outer)}L${at(to, inner)}A${inner} ${inner} 0 0 0 ${at(from, inner)}Z`;
}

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

interface WheelActions {
  choose: (item: DemoItem) => void;
  closed: () => void;
}

/** Two rings side by side. The left stick picks a category, which opens the right ring for the right stick. */
export class ControllerWheel {
  private root_?: HTMLElement;
  private categories_: DemoCategory[] = [];
  /** -1 until the left stick picks one. The right ring stays closed until then. */
  private category_ = -1;
  private item_ = -1;
  private kind_: PadKind = 'xbox';
  private isOpen_ = false;
  private isHeld_ = true;

  constructor(private readonly actions_: WheelActions) {}

  get isOpen(): boolean {
    return this.isOpen_;
  }

  /** @param isHeld true when letting go of LB will open the aimed item. */
  open(parent: HTMLElement, categories: DemoCategory[], isHeld: boolean, kind: PadKind): void {
    this.root_ ??= this.build_(parent);
    this.categories_ = categories;
    this.kind_ = kind;
    this.category_ = -1;
    this.item_ = -1;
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
    const isNewCategory = category >= 0 && category !== this.category_ && category < this.categories_.length;

    if (isNewCategory) {
      this.category_ = category;
      this.item_ = -1;
    }
    const item = wheelSlot(rx, ry, this.item_);
    const isNewItem = item >= 0 && item !== this.item_ && item < this.slots_().length;

    if (isNewItem) {
      this.item_ = item;
    }
    if (isNewCategory || isNewItem) {
      this.render_();
    }
  }

  press(key: number): void {
    if (key === 0) {
      this.commit();
    } else if (key === 1) {
      this.close();
    } else if (key === 14 || key === 15) {
      const size = this.categories_.length;
      const first = key === 14 ? size - 1 : 0;

      this.category_ = this.category_ < 0 ? first : (this.category_ + (key === 14 ? -1 : 1) + size) % size;
      this.item_ = -1;
      this.render_();
    } else if (key === 12 || key === 13) {
      const size = this.slots_().length;

      if (size) {
        const first = key === 12 ? size - 1 : 0;

        this.item_ = this.item_ < 0 ? first : (this.item_ + (key === 12 ? -1 : 1) + size) % size;
        this.render_();
      }
    }
  }

  /** Choose the aimed item, or just close when nothing is aimed. An unavailable item does nothing. */
  commit(): void {
    const item = this.slots_()[this.item_];

    this.close();
    if (item && !item.reason) {
      this.actions_.choose(item);
    }
  }

  private slots_(): DemoItem[] {
    return this.categories_[this.category_]?.items.slice(0, WHEEL_SLOTS) ?? [];
  }

  private build_(parent: HTMLElement): HTMLElement {
    const root = document.createElement('div');

    root.className = 'gp-wheels';
    root.hidden = true;
    for (const name of ['categories', 'items']) {
      const wheel = document.createElement('div');

      wheel.className = 'gp-wheel';
      wheel.dataset.wheel = name;
      wheel.innerHTML = '<div class="gp-hub"><b></b><span></span><div></div></div>';
      const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

      ring.setAttribute('viewBox', `${-RADIUS - 0.5} ${-RADIUS - 0.5} ${RADIUS * 2 + 1} ${RADIUS * 2 + 1}`);
      ring.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < WHEEL_SLOTS; i++) {
        const slice = document.createElementNS('http://www.w3.org/2000/svg', 'g');

        slice.classList.add('gp-slice');
        // The slice itself, and a band on its outer edge that marks the aim.
        for (const d of [slicePath(i, HOLE, RADIUS), slicePath(i, RADIUS - 0.45, RADIUS)]) {
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');

          path.setAttribute('d', d);
          slice.append(path);
        }
        ring.append(slice);
        const slot = document.createElement('div');

        slot.className = 'gp-slot';
        slot.innerHTML = '<img alt=""><i></i><span></span>';
        slot.style.setProperty('--slot', String(i));
        wheel.append(slot);
      }
      wheel.prepend(ring);
      root.append(wheel);
    }
    parent.append(root);

    return root;
  }

  private render_(): void {
    const category = this.categories_[this.category_];
    const items = this.slots_();
    const item = items[this.item_];
    const open: Prompt = this.isHeld_ ? ['lb', 'Let go'] : ['south', 'Choose'];

    this.root_!.querySelector('[data-wheel="items"]')!.classList.toggle('gp-closed', !category);
    this.fill_('categories', this.category_, (i) => this.categories_[i], category?.label ?? 'Pick one', ['leftStick', 'Turn']);
    this.fill_('items', this.item_, (i) => items[i], item?.label ?? 'Pick one', item ? open : ['rightStick', 'Turn'], item?.reason);
  }

  private fill_(wheel: string, selected: number, slotAt: (i: number) => Partial<DemoItem> | undefined, name: string, prompt: Prompt, reason = ''): void {
    const root = this.root_!.querySelector<HTMLElement>(`[data-wheel="${wheel}"]`)!;

    const slices = root.querySelectorAll('.gp-slice');

    root.querySelectorAll<HTMLElement>('.gp-slot').forEach((el, i) => {
      const slot = slotAt(i);
      const img = el.querySelector('img')!;
      const swatch = el.querySelector('i')!;

      for (const part of [el, slices[i]]) {
        part.classList.toggle('gp-empty', !slot);
        part.classList.toggle('gp-dim', Boolean(slot?.reason));
        part.classList.toggle('gp-aimed', i === selected && Boolean(slot));
      }
      el.classList.toggle('gp-on', Boolean(slot?.isActive));
      el.querySelector('span')!.textContent = slot?.label ?? '';
      img.hidden = !slot?.icon;
      if (slot?.icon && img.getAttribute('src') !== slot.icon) {
        img.src = slot.icon;
      }
      swatch.hidden = !slot?.color;
      swatch.style.background = slot?.color ?? '';
    });
    const note = root.querySelector<HTMLElement>('.gp-hub span')!;

    root.querySelector('.gp-hub b')!.textContent = name;
    note.textContent = reason;
    renderPrompts(root.querySelector<HTMLElement>('.gp-hub div')!, reason ? [] : [[prompt]], this.kind_);
  }
}
