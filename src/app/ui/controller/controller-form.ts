const FIELDS = 'button, a[href], input:not([type="hidden"]):not(.select-dropdown), select, textarea, summary, [role="button"], [role="tab"], .menu-selectable, tbody tr, table tr';
const NUMBER = /^-?\d+(?:\.\d+)?$/u;

interface Field {
  /** Element that receives the click or the value. */
  el: HTMLElement;
  /** Element the player sees; a styled checkbox or dropdown hides the real one. */
  box: HTMLElement;
}

interface FormActions {
  hint: (text: string) => void;
  /** Open the on-screen keyboard for a text field. */
  type: (field: HTMLInputElement | HTMLTextAreaElement, label: string) => void;
  close: () => void;
}

const isShown_ = (el: HTMLElement): boolean => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/** Text with a space between child elements, leaving out icon-font names such as "place". */
const text_ = (el: Element | null | undefined): string => {
  if (!el) {
    return '';
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];

  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement?.closest('.material-icons, .material-symbols-outlined, svg')) {
      parts.push(walker.currentNode.textContent ?? '');
    }
  }

  return parts.join(' ').replace(/\s+/gu, ' ').trim();
};

/** Drives any plugin side menu from the pad, so each plugin does not need its own controller screen. */
export class ControllerForm {
  private menu_: HTMLElement | null = null;
  private focus_: Field | null = null;
  private lastIndex_ = 0;
  /** Value to put back when an edit is cancelled. */
  private original_: string | null = null;

  constructor(private readonly actions_: FormActions) {}

  open(menuId: string): void {
    this.close();
    this.menu_ = document.getElementById(menuId);
    this.refresh();
  }

  close(): void {
    this.focus_?.box.classList.remove('gp-focus', 'gp-editing');
    this.focus_ = null;
    this.original_ = null;
    this.lastIndex_ = 0;
    this.menu_ = null;
  }

  /** Put focus on something visible. Panels fill in over several frames, so this is called until it succeeds. */
  refresh(): boolean {
    const fields = this.fields_();
    const current = this.current_(fields);

    this.highlight_(
      current ?? fields.find(({ el }) => el.matches('.kt-action, input, select, textarea, tr')) ?? fields.find(({ el }) => !el.closest('.side-menu-title-bar')) ?? fields[0] ?? null
    );

    return this.focus_ !== null;
  }

  scroll(y: number): void {
    this.scroller_()?.scrollBy(0, y);
  }

  press(key: number): void {
    if (this.original_ !== null) {
      this.edit_(key);

      return;
    }
    if (key >= 12) {
      this.move_(key);
    } else if (key === 0) {
      this.activate_();
    } else if (key === 1) {
      this.back_();
    } else if (key === 2 && this.focus_ && this.isText_(this.focus_.el)) {
      this.actions_.type(this.focus_.el, this.label_(this.focus_));
    } else if (key === 3) {
      this.mainAction_()?.click();
      this.later_();
    } else if (key === 4 || key === 5) {
      this.page_(key === 4 ? -1 : 1);
    }
  }

  private get secondary_(): HTMLElement | null {
    const el = this.menu_ && document.getElementById(`${this.menu_.id}-secondary`);

    return el && isShown_(el) ? el : null;
  }

  private fields_(): Field[] {
    const seen = new Set<HTMLElement>();
    const fields: Field[] = [];

    for (const root of [this.menu_, this.secondary_]) {
      for (const el of root?.querySelectorAll<HTMLElement>(FIELDS) ?? []) {
        // B already closes the panel, and a dropdown's own list is replaced by left and right.
        if (el.matches(':disabled, [aria-disabled="true"], .bmenu-item-disabled') || el.id.endsWith('-close-btn') || el.closest('ul.dropdown-content')) {
          continue;
        }
        // Table rows count only when the plugin made them clickable.
        if (el.matches('tr') && getComputedStyle(el).cursor !== 'pointer') {
          continue;
        }
        const box = this.box_(el);

        if (box && !seen.has(box) && isShown_(box)) {
          seen.add(box);
          fields.push({ el, box });
        }
      }
    }

    return fields;
  }

  private box_(el: HTMLElement): HTMLElement | null {
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      return el.closest('label') ?? (el.id ? document.querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`) : null) ?? el;
    }
    if (el instanceof HTMLSelectElement) {
      return el.closest('.select-wrapper')?.querySelector<HTMLElement>('input.select-dropdown') ?? el;
    }

    return el;
  }

  /** The focused field in a fresh list. Plugins redraw their rows, so fall back to the same id, then the same position. */
  private current_(fields: Field[]): Field | null {
    const old = this.focus_;

    if (!old) {
      return null;
    }

    return (
      fields.find(({ el }) => el === old.el) ??
      fields.find(({ el }) => Boolean(el.id) && el.id === old.el.id) ??
      fields.find(({ el }) => Boolean(el.dataset.sensor) && el.dataset.sensor === old.el.dataset.sensor && el.className === old.el.className) ??
      fields[Math.min(this.lastIndex_, fields.length - 1)] ??
      null
    );
  }

  private highlight_(field: Field | null): void {
    if (this.focus_ && this.focus_.box !== field?.box) {
      this.focus_.box.classList.remove('gp-focus', 'gp-editing');
    }
    this.focus_ = field;
    if (field) {
      this.lastIndex_ = this.fields_().findIndex(({ el }) => el === field.el);
      field.box.classList.add('gp-focus');
      field.box.scrollIntoView({ block: 'nearest' });
    }
    this.hint_();
  }

  private move_(key: number): void {
    const fields = this.fields_();
    const from = this.current_(fields);

    if (!from) {
      if (!this.refresh()) {
        this.scroll(key === 12 ? -90 : 90);
      }

      return;
    }
    const a = from.box.getBoundingClientRect();
    const forward = key === 13 || key === 15;
    const isVertical = key < 14;
    let best: Field | null = null;
    let bestCost = Number.POSITIVE_INFINITY;
    let gap = 0;

    for (const field of fields) {
      if (field.box === from.box || field.box.contains(from.box) || from.box.contains(field.box)) {
        continue;
      }
      const b = field.box.getBoundingClientRect();
      // Controls that overlap left to right count as straight above or below; their centers only break ties.
      const sideways = Math.max(0, b.left - a.right, a.left - b.right) * 0.35 + Math.abs(b.left + b.width / 2 - a.left - a.width / 2) * 0.01;
      let distance: number;

      if (isVertical) {
        distance = forward ? b.top - a.bottom : a.top - b.bottom;
      } else {
        // Left and right stay on the same line.
        if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < Math.min(a.height, b.height) / 3) {
          continue;
        }
        distance = forward ? b.left - a.right : a.left - b.right;
      }
      if (distance < -6) {
        continue;
      }
      const cost = isVertical ? distance + sideways : distance;

      if (cost < bestCost) {
        best = field;
        bestCost = cost;
        gap = distance;
      }
    }
    const height = this.scroller_()?.clientHeight ?? window.innerHeight;

    // Nothing further, or a long read-only stretch first: scroll so its text can be read.
    if (isVertical && (!best || gap > height * 0.8)) {
      this.scroll(forward ? 90 : -90);
    } else if (best) {
      this.highlight_(best);
    }
  }

  private scroller_(): HTMLElement | null {
    let el = this.focus_?.box.parentElement ?? null;

    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/u.test(getComputedStyle(el).overflowY)) {
        return el;
      }
      el = el.parentElement;
    }

    return (
      this.menu_ &&
      ([this.menu_, ...this.menu_.querySelectorAll<HTMLElement>('div')].find(
        (node) => node.scrollHeight > node.clientHeight + 2 && /auto|scroll/u.test(getComputedStyle(node).overflowY)
      ) ??
        null)
    );
  }

  private activate_(): void {
    const field = this.current_(this.fields_());

    if (!field) {
      this.refresh();

      return;
    }
    const { el } = field;

    this.highlight_(field);
    if (el instanceof HTMLSelectElement) {
      this.startEdit_(String(el.selectedIndex));
    } else if (this.isText_(el)) {
      if (NUMBER.test(el.value) || el.type === 'range') {
        this.startEdit_(el.value);
      } else {
        this.actions_.type(el, this.label_(field));
      }
    } else {
      el.click();
      this.later_();
    }
  }

  private isText_(el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement {
    return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'color'].includes(el.type));
  }

  private startEdit_(value: string): void {
    this.original_ = value;
    this.focus_!.box.classList.add('gp-editing');
    this.hint_();
  }

  private edit_(key: number): void {
    const el = this.focus_?.el;

    if (!el?.isConnected) {
      this.original_ = null;
      this.refresh();

      return;
    }
    if (key >= 12) {
      if (el instanceof HTMLSelectElement) {
        const delta = key === 12 || key === 14 ? -1 : 1;
        let index = el.selectedIndex + delta;

        while (el.options[index]?.disabled) {
          index += delta;
        }
        if (el.options[index]) {
          el.selectedIndex = index;
          this.show_(el);
        }
      } else if (this.isText_(el)) {
        this.stepNumber_(el as HTMLInputElement, key);
      }
      this.hint_();
    } else if (key === 0 || key === 1) {
      const original = this.original_;

      this.original_ = null;
      this.focus_!.box.classList.remove('gp-editing');
      if (el instanceof HTMLSelectElement) {
        if (key === 1) {
          el.selectedIndex = Number(original);
          this.show_(el);
        } else if (String(el.selectedIndex) !== original) {
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (this.isText_(el)) {
        const isChanged = el.value !== original;

        if (key === 1 && isChanged) {
          el.value = original!;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (isChanged) {
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      this.later_();
    }
  }

  /** Left and right change by one step, up and down by ten. */
  private stepNumber_(el: HTMLInputElement, key: number): void {
    const decimals = el.value.split('.')[1]?.length ?? 0;
    const step = Number(el.step) || 1;
    const sign = key === 14 || key === 13 ? -1 : 1;
    const min = el.min === '' || el.min === undefined ? Number.NEGATIVE_INFINITY : Number(el.min);
    const max = el.max === '' || el.max === undefined ? Number.POSITIVE_INFINITY : Number(el.max);
    const next = Math.max(min, Math.min(max, Number(el.value) + sign * step * (key < 14 ? 10 : 1)));

    el.value = next.toFixed(Math.max(decimals, String(step).split('.')[1]?.length ?? 0));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** A styled dropdown shows a separate read-only input; keep it in step while choosing. */
  private show_(el: HTMLSelectElement): void {
    const shown = el.closest('.select-wrapper')?.querySelector<HTMLInputElement>('input.select-dropdown');

    if (shown) {
      shown.value = text_(el.selectedOptions[0]);
    }
  }

  private back_(): void {
    const secondary = this.secondary_;

    if (secondary) {
      document.getElementById(`${secondary.id}-close-btn`)?.click();
      this.later_();
    } else {
      this.actions_.close();
    }
  }

  private page_(delta: number): void {
    const tabs = Array.from(this.menu_?.querySelectorAll<HTMLElement>('ul.tabs a, [role="tab"]') ?? []).filter(isShown_);

    if (tabs.length > 1) {
      const active = tabs.findIndex((tab) => tab.matches('.active, [aria-selected="true"]'));

      tabs[(active + delta + tabs.length) % tabs.length].click();
      this.later_();

      return;
    }
    const fields = this.fields_();
    const index = fields.findIndex(({ el }) => el === this.focus_?.el);

    if (fields.length > 12 && index >= 0) {
      this.highlight_(fields[Math.max(0, Math.min(fields.length - 1, index + delta * 10))]);
    } else {
      this.scroll(delta * (this.scroller_()?.clientHeight ?? 400) * 0.8);
    }
  }

  private mainAction_(): HTMLElement | null {
    const buttons = Array.from((this.secondary_ ?? this.menu_)?.querySelectorAll<HTMLButtonElement>('button') ?? []).filter((el) => !el.disabled && isShown_(el));
    const submits = buttons.filter((el) => el.type === 'submit' && el.classList.contains('kt-action'));
    const actions = buttons.filter((el) => el.classList.contains('kt-action') && !el.classList.contains('menu-selectable'));

    return submits[0] ?? (actions.length === 1 ? actions[0] : null);
  }

  /** Clicks redraw panels a frame or more later. */
  private later_(): void {
    const menu = this.menu_;

    this.hint_();
    for (const delay of [50, 400]) {
      setTimeout(() => {
        if (menu && menu === this.menu_ && this.original_ === null) {
          this.refresh();
        }
      }, delay);
    }
  }

  private label_({ el, box }: Field): string {
    const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const isInput = el.matches('input, select, textarea');
    const chip = el.closest('.kt-chip')?.querySelector('.kt-chip-label');
    const names = [
      chip && `Remove ${text_(chip)}`,
      text_(label),
      isInput ? '' : text_(el),
      text_(el.closest('.input-field')?.querySelector('label')),
      el.getAttribute('aria-label'),
      el.getAttribute('kt-tooltip'),
      el.matches('textarea') ? '' : text_(box),
      el.title,
      el.getAttribute('placeholder'),
      text_(el.closest('.kt-section')?.querySelector('.kt-section-label')),
    ];

    // Icons such as "×" and blank labels do not name a control.
    return (names.find((name) => name && /[\p{L}\p{N}]/u.test(name)) ?? '').replace(/\s*:$/u, '').slice(0, 60);
  }

  private hint_(): void {
    const field = this.focus_;

    if (!this.menu_) {
      return;
    }
    if (!field) {
      this.actions_.hint('↑ ↓  Scroll     B  Close     Hold LB  Tools');

      return;
    }
    const { el } = field;
    let label = this.label_(field);

    if (el instanceof HTMLSelectElement) {
      label += `${label && ':  '}${text_(el.selectedOptions[0])}`;
    } else if (this.isText_(el)) {
      label += `:  ${el.value || 'empty'}`;
    } else if (el instanceof HTMLInputElement) {
      label += el.checked ? ':  On' : ':  Off';
    }
    if (this.original_ !== null) {
      const controls = el instanceof HTMLSelectElement ? '◀ ▶  Change' : '◀ ▶  ±1 step     ▲ ▼  ±10 steps';

      this.actions_.hint(`${label}\n${controls}     A  Keep     B  Undo`);

      return;
    }
    const isEditable = el instanceof HTMLSelectElement || this.isText_(el);
    const main = this.mainAction_();
    const typing = this.isText_(el) && NUMBER.test(el.value) ? '     X  Type' : '';
    const run =
      main && main !== el
        ? `     Y  ${
            text_(main)
              .replace(/[^\p{L}\p{N}\s]/gu, '')
              .trim() || 'Run'
          }`
        : '';

    this.actions_.hint(`${label}\nA  ${isEditable ? 'Edit' : 'Choose'}${typing}${run}     LB / RB  Page     B  Close     Hold LB  Tools`);
  }
}
