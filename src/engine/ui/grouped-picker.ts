/**
 * grouped-picker.ts is a reusable "app drawer" picker: it enhances a native `<select>` that uses
 * `<optgroup>`s. The select stays in the DOM (hidden) as the source of truth, so existing code that reads
 * `select.value` or listens for `change` keeps working. A trigger button shows the current choice; clicking
 * it opens a drawer with a search box and collapsible groups. Choosing an entry sets the select's value and
 * dispatches `change`. Options are re-read each time the drawer opens. No dependency on any plugin.
 */
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import './grouped-picker.css';

export interface GroupedPickerOptions {
  /** Drawer heading and accessible name. */
  title: string;
  /** Placeholder for the search box. */
  searchPlaceholder?: string;
  /** Text for the empty-search state. */
  noResultsText?: string;
  /** Multi-select mode: items toggle, the drawer stays open, the trigger shows a summary. */
  multiple?: boolean;
  /** Trigger text when nothing is selected in multiple mode. */
  emptyText?: string;
  /** Trigger summary in multiple mode; receives the selected labels. Defaults to a comma list. */
  summarize?: (labels: string[]) => string;
  /** Like summarize, but the optional count (e.g. "+3") renders in a non-shrinking span the ellipsis cannot hide. */
  summarizeParts?: (labels: string[]) => { label: string; count?: string };
}

interface PickerGroup {
  label: string;
  options: { value: string; text: string }[];
}

const cleanText_ = (el: Element): string => (el.textContent ?? '').replace(/\s+/gu, ' ').trim();

export class GroupedPicker {
  private readonly select_: HTMLSelectElement;
  private readonly options_: GroupedPickerOptions;
  private readonly trigger_: HTMLButtonElement;
  private drawer_: HTMLElement | null = null;
  private searchEl_: HTMLInputElement | null = null;
  private bodyEl_: HTMLElement | null = null;
  private groups_: PickerGroup[] = [];
  /** Group open/closed state the user left behind, so a re-render (choosing an item) keeps expanded groups open (#450). */
  private readonly groupOpen_ = new Map<string, boolean>();
  private lastQuery_ = '';
  private readonly onSelectChange_ = (): void => this.updateTrigger_();
  /** #486: Escape closes the drawer wherever focus is (the drawer-level handler only sees keys while focus is inside it). */
  private readonly onDocKeyDown_ = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.drawer_) {
      e.stopPropagation();
      this.close();
    }
  };
  private readonly onKeyDown_ = (e: KeyboardEvent): void => {
    // Keep typed letters and arrows from reaching the global shortcut handlers.
    e.stopPropagation();
    if (e.key === 'Escape') {
      this.close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      this.moveFocus_(e);
    }
  };

  constructor(select: HTMLSelectElement, options: GroupedPickerOptions) {
    this.select_ = select;
    this.options_ = options;
    select.classList.add('no-autoinit', 'kt-picker-source');
    select.style.display = 'none';

    this.trigger_ = document.createElement('button');
    this.trigger_.type = 'button';
    this.trigger_.className = 'kt-picker-trigger';
    this.trigger_.setAttribute('aria-haspopup', 'dialog');
    this.trigger_.setAttribute('aria-expanded', 'false');
    this.trigger_.addEventListener('click', () => this.open());
    select.after(this.trigger_);

    select.addEventListener('change', this.onSelectChange_);
    // #486: the drawer lives on <body>, so it must close with its parent menu and when another menu takes over.
    EventBus.getInstance().on(EventBusEvent.hideSideMenus, () => this.close());
    this.updateTrigger_();
  }

  /** Text of the currently selected option, whitespace-collapsed. */
  getSelectedText(): string {
    const opt = this.select_.selectedOptions?.[0];

    return opt ? cleanText_(opt) : '';
  }

  /** Re-syncs the trigger text with the select (call after setting `select.value` without a change event). */
  refresh(): void {
    this.updateTrigger_();
  }

  isOpen(): boolean {
    return !!this.drawer_;
  }

  open(): void {
    if (this.drawer_) {
      return;
    }
    this.groups_ = this.readGroups_();

    const drawer = document.createElement('div');

    drawer.className = 'kt-picker-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', this.options_.title);

    const head = document.createElement('div');

    head.className = 'kt-picker-head';
    const title = document.createElement('span');

    title.className = 'kt-picker-title';
    title.textContent = this.options_.title;
    const closeBtn = document.createElement('button');

    closeBtn.type = 'button';
    closeBtn.className = 'kt-picker-close';
    closeBtn.setAttribute('aria-label', t7e('Common.close'));
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.close());
    head.append(title, closeBtn);

    const search = document.createElement('input');

    search.type = 'search';
    search.className = 'kt-picker-search keyboard-priority';
    search.placeholder = this.options_.searchPlaceholder ?? '';
    search.setAttribute('aria-label', this.options_.searchPlaceholder ?? this.options_.title);
    search.addEventListener('input', () => this.render_());

    const body = document.createElement('div');

    body.className = 'kt-picker-body';
    body.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-picker-value]');

      if (item) {
        this.choose_(item.dataset.pickerValue ?? '');
      }
    });

    drawer.append(head, search, body);
    drawer.addEventListener('keydown', this.onKeyDown_);
    document.addEventListener('keydown', this.onDocKeyDown_, true);
    document.body.appendChild(drawer);
    this.drawer_ = drawer;
    this.searchEl_ = search;
    this.bodyEl_ = body;
    this.trigger_.setAttribute('aria-expanded', 'true');
    this.render_();
    search.focus();
  }

  close(): void {
    if (!this.drawer_) {
      return;
    }
    document.removeEventListener('keydown', this.onDocKeyDown_, true);
    this.drawer_.remove();
    this.drawer_ = null;
    this.groupOpen_.clear();
    this.lastQuery_ = '';
    this.searchEl_ = null;
    this.bodyEl_ = null;
    this.trigger_.setAttribute('aria-expanded', 'false');
    this.trigger_.focus();
  }

  destroy(): void {
    this.close();
    this.select_.removeEventListener('change', this.onSelectChange_);
    this.trigger_.remove();
    this.select_.style.display = '';
    this.select_.classList.remove('kt-picker-source');
  }

  private choose_(value: string): void {
    if (this.options_.multiple) {
      const opt = Array.from(this.select_.options).find((o) => o.value === value);

      if (opt) {
        opt.selected = !opt.selected;
      }
      this.select_.dispatchEvent(new Event('change', { bubbles: true }));
      this.updateTrigger_();
      this.render_();

      return;
    }
    this.select_.value = value;
    this.select_.dispatchEvent(new Event('change', { bubbles: true }));
    this.updateTrigger_();
    this.close();
  }

  private updateTrigger_(): void {
    if (this.options_.multiple) {
      this.updateMultiTrigger_();

      return;
    }
    this.trigger_.textContent = this.getSelectedText() || this.options_.title;
    this.trigger_.title = this.options_.title;
  }

  private updateMultiTrigger_(): void {
    const labels = Array.from(this.select_.selectedOptions).map(cleanText_);
    const parts = labels.length > 0 ? this.options_.summarizeParts?.(labels) : undefined;

    this.trigger_.classList.toggle('kt-picker-trigger--count', Boolean(parts?.count));
    if (parts) {
      this.setTriggerParts_(parts);
    } else {
      this.trigger_.textContent = this.getTriggerSummary_(labels);
    }
    // Full selection as the tooltip: the trigger text is ellipsised when several items are chosen (#500).
    this.trigger_.title = labels.length === 0 ? this.options_.title : `${this.options_.title}: ${labels.join(', ')}`;
  }

  private getTriggerSummary_(labels: string[]): string {
    return labels.length === 0 ? (this.options_.emptyText ?? this.options_.title) : (this.options_.summarize?.(labels) ?? labels.join(', '));
  }

  private setTriggerParts_(parts: { label: string; count?: string }): void {
    // The count lives in its own non-shrinking span so the label ellipsis can never hide it (#521).
    const label = document.createElement('span');
    const count = document.createElement('span');

    label.className = 'kt-picker-trigger-label';
    label.textContent = parts.label;
    count.className = 'kt-picker-trigger-count';
    count.textContent = parts.count as string;
    this.trigger_.replaceChildren(label, ...(parts.count ? [count] : []));
  }

  /** Arrow/Home/End navigation over the search box, group headings and visible items. */
  private moveFocus_(e: KeyboardEvent): void {
    if (!this.drawer_ || !this.searchEl_ || !this.bodyEl_) {
      return;
    }
    const stops = this.getFocusStops_(this.searchEl_, this.bodyEl_);
    const cur = stops.indexOf(document.activeElement as HTMLElement);
    const next = nextFocusIndex_(e.key, cur, stops.length);

    if (next === null) {
      return;
    }
    e.preventDefault();
    stops[next]?.focus();
    stops[next]?.scrollIntoView?.({ block: 'nearest' });
  }

  private getFocusStops_(searchEl: HTMLElement, bodyEl: HTMLElement): HTMLElement[] {
    const stops: HTMLElement[] = [searchEl];

    bodyEl.querySelectorAll<HTMLElement>('summary, .kt-picker-item').forEach((el) => {
      const details = el.closest('details');

      if (el.tagName === 'SUMMARY' || !details || details.open) {
        stops.push(el);
      }
    });

    return stops;
  }

  private readGroups_(): PickerGroup[] {
    const groups: PickerGroup[] = [];
    const loose: PickerGroup = { label: '', options: [] };

    for (const child of Array.from(this.select_.children)) {
      if (child.tagName === 'OPTGROUP') {
        groups.push({
          label: child.getAttribute('label') ?? '',
          options: Array.from(child.querySelectorAll('option')).map((o) => ({ value: o.value, text: cleanText_(o) })),
        });
      } else if (child.tagName === 'OPTION') {
        loose.options.push({ value: (child as HTMLOptionElement).value, text: cleanText_(child) });
      }
    }

    return loose.options.length > 0 ? [loose, ...groups] : groups;
  }

  private rememberGroupOpenState_(bodyEl: HTMLElement): void {
    // Remember what the user expanded or collapsed before the DOM is rebuilt (search-driven opens are not the user's choice).
    if (this.lastQuery_ === '') {
      bodyEl.querySelectorAll<HTMLDetailsElement>('details.kt-picker-group').forEach((d) => {
        const label = d.dataset.groupLabel;

        if (label !== undefined) {
          this.groupOpen_.set(label, d.open);
        }
      });
    }
  }

  private buildGroupEl_(group: PickerGroup, opts: PickerGroup['options'], query: string, selectedSet: Set<string>): HTMLDetailsElement {
    // An unlabeled group is a plain div: a <details> without a <summary> makes the browser draw a stray "Details"
    // disclosure heading above its buttons (#105).
    const details = document.createElement(group.label ? 'details' : 'div') as HTMLDetailsElement;

    details.className = 'kt-picker-group';
    if (group.label) {
      // Collapsed by default; a search or the group holding the current choice opens it.
      details.dataset.groupLabel = group.label;
      details.open = query !== '' || (this.groupOpen_.get(group.label) ?? opts.some((o) => selectedSet.has(o.value)));
      const summary = document.createElement('summary');

      summary.textContent = `${group.label} (${opts.length})`;
      details.appendChild(summary);
    }
    for (const o of opts) {
      details.appendChild(this.buildItemButton_(o, selectedSet));
    }

    return details;
  }

  private buildItemButton_(o: PickerGroup['options'][number], selectedSet: Set<string>): HTMLButtonElement {
    const btn = document.createElement('button');

    btn.type = 'button';
    btn.className = 'kt-picker-item';
    btn.dataset.pickerValue = o.value;
    btn.textContent = o.text;
    if (selectedSet.has(o.value)) {
      btn.classList.add('kt-picker-item-selected');
      btn.setAttribute(this.options_.multiple ? 'aria-pressed' : 'aria-current', 'true');
    } else if (this.options_.multiple) {
      btn.setAttribute('aria-pressed', 'false');
    }

    return btn;
  }

  private getSelectedSet_(): Set<string> {
    return new Set(this.options_.multiple ? Array.from(this.select_.selectedOptions).map((o) => o.value) : [this.select_.value]);
  }

  private buildEmptyEl_(): HTMLDivElement {
    const empty = document.createElement('div');

    empty.className = 'kt-picker-empty';
    empty.textContent = this.options_.noResultsText ?? '';

    return empty;
  }

  private render_(): void {
    if (!this.bodyEl_) {
      return;
    }
    const query = (this.searchEl_?.value ?? '').trim().toLowerCase();
    const prevScroll = this.bodyEl_.scrollTop;

    this.rememberGroupOpenState_(this.bodyEl_);
    this.lastQuery_ = query;
    const selectedSet = this.getSelectedSet_();
    const frag = document.createDocumentFragment();
    let shown = 0;

    for (const group of this.groups_) {
      const opts = filterGroupOptions_(group, query);

      if (opts.length === 0) {
        continue;
      }
      shown += opts.length;

      const details = this.buildGroupEl_(group, opts, query, selectedSet);

      frag.appendChild(details);
    }

    if (shown === 0) {
      frag.appendChild(this.buildEmptyEl_());
    }
    this.bodyEl_.replaceChildren(frag);
    this.bodyEl_.scrollTop = prevScroll;
  }
}

/** Next focus index for Arrow/Home/End over `count` stops, or null when the key does not move focus. */
function nextFocusIndex_(key: string, cur: number, count: number): number | null {
  if (key === 'ArrowDown') {
    return Math.min(count - 1, cur + 1);
  }
  if (key === 'ArrowUp') {
    return Math.max(0, cur - 1);
  }
  if (cur > 0) {
    // Home/End move within the list only (the search box keeps its caret keys).
    return key === 'Home' ? 1 : count - 1;
  }

  return null;
}

function filterGroupOptions_(group: PickerGroup, query: string): PickerGroup['options'] {
  const groupMatches = query !== '' && group.label.toLowerCase().includes(query);

  return query === '' || groupMatches ? group.options : group.options.filter((o) => o.text.toLowerCase().includes(query));
}
