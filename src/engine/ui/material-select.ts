import { Dropdown } from '@materializecss/materialize';

/**
 * KeepTrack's styled `<select>`.
 *
 * It renders the DOM Materialize v2's FormSelect rendered (`.select-wrapper.input-field` with a caret, a read-only
 * `input.select-dropdown` trigger, the label, a `ul.dropdown-content.select-dropdown` list and the real select inside
 * `.hide-select`) and uses Materialize's Dropdown for placement, animation and outside clicks, so the control looks
 * the same. It differs in when the list rows exist:
 *
 * - Lazy: the `<ul>` is empty until the dropdown opens. Rows are built from the select (or its item array) on open
 *   and dropped when the close animation ends, so an idle page holds no rows and every open reads the current options.
 * - Windowed: a list with {@link MATERIAL_SELECT_WINDOW_THRESHOLD} or more rows renders only the visible rows plus
 *   {@link MATERIAL_SELECT_OVERSCAN} on each side, between two spacer `<li>`s that keep the full scroll height.
 * - Array-backed: {@link setMaterialSelectItems} gives a select its options as data. The `<select>` then holds only an
 *   `<option>` per selected value, so `select.value`, `selectedIndex`, `selectedOptions`, FormData and `change` keep
 *   working without one element per option.
 */

/** One option of an array-backed select. Consecutive items with the same `group` render under one group header. */
export interface MaterialSelectItem {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

/** Lists with at least this many rows (options plus group headers) render windowed; shorter lists render in full. */
export const MATERIAL_SELECT_WINDOW_THRESHOLD = 50;
/** Rows rendered above and below the visible part of a windowed list. */
export const MATERIAL_SELECT_OVERSCAN = 6;
/** Row height used before a row has been measured (Materialize's `.dropdown-content li` min-height). */
const FALLBACK_ROW_PX = 50;
/** Type-ahead buffer reset: one second after the last typed character. */
const TYPE_AHEAD_RESET_MS = 1000;

interface ItemStore {
  items: MaterialSelectItem[];
  byValue: Map<string, MaterialSelectItem>;
  /** The selection when the items were set: what `form.reset()` restores. */
  defaults: string[];
}

interface Row {
  isGroup: boolean;
  label: string;
  /** Option markup for DOM-backed rows (Materialize copied `option.innerHTML`); null for data rows. */
  html: string | null;
  value: string;
  disabled: boolean;
  option: HTMLOptionElement | null;
  inGroup: boolean;
  icon: string | null;
  iconClasses: string | null;
  /** Position among option rows (1-based), for aria-posinset. */
  pos: number;
}

interface SelectHooks {
  container?: HTMLElement;
  onOpenStart?: () => void;
  onCloseEnd?: () => void;
}

/** A typed character: one letter, digit, punctuation mark or symbol (any script). Space is handled apart. */
const TYPE_AHEAD_CHAR_ = /^[\p{L}\p{N}\p{P}\p{S}]$/u;

/** A row's text as Materialize's type-ahead read it (`li.innerText`, lower-cased). */
const rowText_ = (row: Row): string => row.label.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();

let measureContext_: CanvasRenderingContext2D | null | undefined;

/** A 2D context for text metrics; null where canvas is unavailable. */
function getMeasureContext_(): CanvasRenderingContext2D | null {
  if (measureContext_ === undefined) {
    const ctx = document.createElement('canvas').getContext('2d');

    measureContext_ = ctx && typeof ctx.measureText === 'function' ? ctx : null;
  }

  return measureContext_;
}

const itemStores_ = new WeakMap<HTMLSelectElement, ItemStore>();
const instances_ = new WeakMap<HTMLSelectElement, KtMaterialSelect>();
const hookedSelects_ = new WeakSet<HTMLSelectElement>();
const resetDocuments_ = new WeakSet<Document>();
let idCounter_ = 0;

// Guarded so the module imports without a DOM (bun and node-env tests reach it through the plugin API facade).
const selectProto_ = typeof HTMLSelectElement === 'undefined' ? null : HTMLSelectElement.prototype;
const nativeValue_ = (selectProto_ ? Object.getOwnPropertyDescriptor(selectProto_, 'value') : undefined) as PropertyDescriptor;
const nativeSelectedIndex_ = (selectProto_ ? Object.getOwnPropertyDescriptor(selectProto_, 'selectedIndex') : undefined) as PropertyDescriptor;

/*
 * Tag checks instead of `instanceof`: unit tests run the DOM from a second jsdom window, whose element classes are not
 * the globals.
 */
const isOption_ = (el: Element | null): el is HTMLOptionElement => el?.tagName === 'OPTION';
const isOptGroup_ = (el: Element | null): el is HTMLOptGroupElement => el?.tagName === 'OPTGROUP';

/** Unit tests mock Materialize with plain objects; the styled control needs the real Dropdown class. */
const isMaterializeAvailable_ = (): boolean => typeof Dropdown === 'function';

const nextId_ = (): string => {
  idCounter_ += 1;

  return `${Date.now().toString(36)}-${idCounter_.toString(36)}`;
};

/**
 * Own `value` / `selectedIndex` properties on a select: writes still go through the native setters, but an
 * array-backed select first swaps in the `<option>` for the written value, and the styled trigger follows the write.
 */
function hookSelectProps_(select: HTMLSelectElement): void {
  if (hookedSelects_.has(select)) {
    return;
  }
  hookedSelects_.add(select);
  listenForFormReset_(select.ownerDocument);

  Object.defineProperty(select, 'value', {
    configurable: true,
    enumerable: true,
    get(this: HTMLSelectElement): string {
      return nativeValue_.get?.call(this) as string;
    },
    set(this: HTMLSelectElement, v: string) {
      const store = itemStores_.get(this);
      const value = String(v);

      if (store?.byValue.has(value)) {
        writeSelectedValues_(this, store, [value]);
      } else {
        nativeValue_.set?.call(this, v);
      }
      instances_.get(this)?.syncTrigger();
    },
  });

  Object.defineProperty(select, 'selectedIndex', {
    configurable: true,
    enumerable: true,
    get(this: HTMLSelectElement): number {
      return nativeSelectedIndex_.get?.call(this) as number;
    },
    set(this: HTMLSelectElement, v: number) {
      nativeSelectedIndex_.set?.call(this, v);
      instances_.get(this)?.syncTrigger();
    },
  });
}

/**
 * `form.reset()` resets each option to its `defaultSelected`, but an array-backed select holds only the options of its
 * current selection. Before the reset runs, put back the options of the selection the items were set with; after it,
 * let every styled trigger in the form show the reset selection.
 */
function listenForFormReset_(doc: Document): void {
  if (resetDocuments_.has(doc)) {
    return;
  }
  resetDocuments_.add(doc);
  doc.addEventListener('reset', (e: Event) => {
    const form = e.target as HTMLFormElement | null;

    if (e.defaultPrevented || form?.tagName !== 'FORM') {
      return;
    }
    const selects = Array.from(form.elements).filter((el): el is HTMLSelectElement => el.tagName === 'SELECT');

    for (const select of selects) {
      const store = itemStores_.get(select);

      if (store) {
        writeSelectedValues_(select, store, store.defaults);
      }
    }
    // The reset itself runs after this event's listeners.
    setTimeout(() => {
      for (const select of selects) {
        instances_.get(select)?.syncFromSelect();
      }
    }, 0);
  });
}

/** Replace an array-backed select's options with one selected `<option>` per value, in item order. */
function writeSelectedValues_(select: HTMLSelectElement, store: ItemStore, values: readonly string[]): void {
  const wanted = new Set(values);
  const options: HTMLOptionElement[] = [];

  for (const item of store.items) {
    if (wanted.has(item.value)) {
      const option = select.ownerDocument.createElement('option');

      option.text = item.label;
      option.value = item.value;
      option.defaultSelected = true;
      option.selected = true;
      option.disabled = Boolean(item.disabled);
      options.push(option);
      wanted.delete(item.value);
      if (!select.multiple) {
        break;
      }
    }
  }
  select.replaceChildren(...options);
}

/**
 * Give a select its options as data instead of `<option>` elements.
 *
 * The select keeps a real `<option>` only for each selected value. The current selection is kept where it is still
 * in `items` (or `value` is used when given); a single select with no match falls back to the first enabled item,
 * like a native select. Writing `select.value` later works for any item value. Call again to replace the items.
 */
export function setMaterialSelectItems(select: HTMLSelectElement, items: readonly MaterialSelectItem[], value?: string | readonly string[]): void {
  const store: ItemStore = { items: [...items], byValue: new Map(items.map((item) => [item.value, item])), defaults: [] };
  const current = value ?? (select.multiple ? Array.from(select.selectedOptions, (option) => option.value) : select.value);
  const wanted = (typeof current === 'string' ? [current] : [...current]).filter((v) => store.byValue.has(v));

  if (!select.multiple && wanted.length === 0) {
    const first = store.items.find((item) => !item.disabled) ?? store.items[0];

    if (first) {
      wanted.push(first.value);
    }
  }

  store.defaults = [...wanted];
  itemStores_.set(select, store);
  hookSelectProps_(select);
  writeSelectedValues_(select, store, wanted);
  instances_.get(select)?.onSourceChanged();
}

/**
 * Every option of a select as data: the item array of an array-backed select, otherwise its `<option>` elements
 * (with the label of an enclosing `<optgroup>` as `group`).
 */
export function getMaterialSelectItems(select: HTMLSelectElement): readonly MaterialSelectItem[] {
  const store = itemStores_.get(select);

  if (store) {
    return store.items;
  }

  return Array.from(select.options, (option) => {
    const group = isOptGroup_(option.parentElement) ? option.parentElement.label : '';
    const item: MaterialSelectItem = { value: option.value, label: option.text };

    if (group) {
      item.group = group;
    }
    if (option.disabled) {
      item.disabled = true;
    }

    return item;
  });
}

/** True when the select's options are held as data ({@link setMaterialSelectItems}). */
export function isMaterialSelectArrayBacked(select: HTMLSelectElement): boolean {
  return itemStores_.has(select);
}

/**
 * Toggles `.kt-select-open` on every `.input-field` around a select. The select sits in `.select-wrapper.input-field`,
 * often inside the row's own tooltipped `.input-field`; the outer one holds the stacking context that has to rise
 * above the rows below.
 */
function setSelectFieldsOpen_(select: Element, isOpen: boolean): void {
  for (let field = select.closest('.input-field'); field; field = field.parentElement?.closest('.input-field') ?? null) {
    field.classList.toggle('kt-select-open', isOpen);
  }
}

/**
 * Viewport-sized, click-through layer that open select lists attach to instead of <body>.
 *
 * Materialize's `_placeDropdown` sets `style.position = 'relative'` on the dropdown's fallback ancestor when it
 * computes as static. With `container: document.body` that ancestor is <body> itself, which re-lays-out the whole app
 * (canvas, top bar, menus) and blanked the page (#266 regression). A fixed layer is already positioned, so <body> is
 * never touched, and the layer sits outside every scroll container so nothing clips the list.
 */
function getSelectPortal_(): HTMLElement {
  let portal = document.getElementById('kt-select-portal');

  if (!portal) {
    portal = document.createElement('div');
    portal.id = 'kt-select-portal';
    portal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;overflow:visible;pointer-events:none;z-index:10000;';
    document.body.append(portal);
  }

  return portal;
}

function restoreSelectLabel_(select: HTMLSelectElement): void {
  /*
   * The control moves a `<label for="<select id>">` INSIDE its wrapper on init, and destroy() removes that wrapper,
   * so the label would be deleted on every re-init. Move it back out next to the wrapper first; init moves it in again.
   */
  const wrapper = select.closest('.select-wrapper');
  const label = select.id && wrapper ? [...wrapper.querySelectorAll('label')].find((el) => el.htmlFor === select.id) : null;

  if (wrapper && label) {
    wrapper.after(label);
  }
}

/** The styled control for one select. Created by {@link refreshMaterialSelect}. */
class KtMaterialSelect {
  readonly el: HTMLSelectElement;
  readonly wrapper: HTMLDivElement;
  readonly input: HTMLInputElement;
  readonly list: HTMLUListElement;
  private readonly isMultiple_: boolean;
  private readonly hooks_: SelectHooks;
  private readonly listId_: string;
  private dropdown_: Dropdown | null = null;
  private observer_: MutationObserver | null = null;
  private isDestroyed_ = false;

  /** Row model of the open list; null while closed. */
  private rows_: Row[] | null = null;
  private optionCount_ = 0;
  private isWindowed_ = false;
  private heights_: number[] = [];
  private offsets_: number[] = [0];
  /** Measured height of one row of each kind ({@link rowKind_}): read once per open and again after a resize. */
  private readonly kindHeights_ = new Map<string, number>();
  private readonly rendered_ = new Map<number, HTMLLIElement>();
  private topSpacer_: HTMLLIElement | null = null;
  /** Fills the gap between the visible window and a focused row rendered outside it. */
  private midSpacer_: HTMLLIElement | null = null;
  private bottomSpacer_: HTMLLIElement | null = null;
  /** Hidden copy of the widest row, so a windowed list is as wide (and has the same horizontal scrollbar) as a full one. */
  private strut_: HTMLLIElement | null = null;
  /** Scroll position asked for while the list has no layout (jsdom); the real scrollTop wins whenever it exists. */
  private viewTop_ = 0;
  /** The list's clientHeight, read on open, at the end of the open animation and after a resize; 0 without layout. */
  private viewportPx_ = 0;
  /**
   * Scroll position of a windowed list when it last closed. Materialize kept every row in a list that was only hidden,
   * and Chrome keeps the scroll offset of an element across display:none, so its list reopened where it was left.
   */
  private savedScrollTop_ = 0;
  private frame_: number | null = null;
  private needsMeasure_ = false;
  private focused_ = -1;
  private typeQuery_ = '';
  private readonly typeTimers_ = new Set<ReturnType<typeof setTimeout>>();

  constructor(select: HTMLSelectElement, hooks: SelectHooks) {
    this.el = select;
    this.hooks_ = hooks;
    this.isMultiple_ = select.multiple;
    this.listId_ = `select-options-${nextId_()}`;

    // Same order of operations as Materialize's FormSelect._setupDropdown, so the resulting DOM is identical.
    const nativeTabIndex = select.tabIndex;

    select.tabIndex = -1;
    const labelEl = select.id ? document.querySelector(`[for="${select.id}"]`) : null;

    this.wrapper = document.createElement('div');
    this.wrapper.classList.add('select-wrapper', 'input-field');
    select.before(this.wrapper);
    const hiddenDiv = document.createElement('div');

    hiddenDiv.classList.add('hide-select');
    this.wrapper.append(hiddenDiv);
    hiddenDiv.appendChild(select);
    if (select.disabled) {
      this.wrapper.classList.add('disabled');
    }

    this.list = document.createElement('ul');
    this.list.id = this.listId_;
    this.list.setAttribute('popover', 'auto');
    this.list.classList.add('dropdown-content', 'select-dropdown');
    this.list.setAttribute('role', 'listbox');
    this.list.setAttribute('aria-multiselectable', this.isMultiple_.toString());
    if (this.isMultiple_) {
      this.list.classList.add('multiple-select-dropdown');
    }
    this.wrapper.append(this.list);

    this.input = document.createElement('input');
    this.input.id = `m_select-input-${nextId_()}`;
    this.input.classList.add('select-dropdown', 'dropdown-trigger');
    this.input.type = 'text';
    this.input.readOnly = true;
    this.input.setAttribute('data-target', this.listId_);
    this.input.setAttribute('aria-readonly', 'true');
    this.input.setAttribute('aria-required', select.hasAttribute('required').toString());
    if (select.disabled) {
      this.input.disabled = true;
    }
    this.input.setAttribute('tabindex', nativeTabIndex.toString());
    for (const attr of Array.from(select.attributes)) {
      if (attr.name.startsWith('aria-')) {
        this.input.setAttribute(attr.name, attr.value);
      }
    }
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-expanded', 'false');
    this.input.setAttribute('aria-owns', this.listId_);
    this.input.setAttribute('aria-controls', this.listId_);
    this.input.placeholder = ' ';
    this.wrapper.prepend(this.input);
    this.syncTrigger();

    const caret = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

    caret.classList.add('caret');
    caret.setAttribute('height', '24');
    caret.setAttribute('width', '24');
    caret.setAttribute('viewBox', '0 0 24 24');
    caret.setAttribute('aria-hidden', 'true');
    caret.innerHTML = '<path d="M7 10l5 5 5-5z"/><path d="M0 0h24v24H0z" fill="none"/>';
    this.wrapper.prepend(caret);

    /*
     * Materialize skipped the Dropdown for a select disabled at init; a disabled input gets no click or key events,
     * so creating it anyway behaves the same and lets the select be enabled later. The constructor is called directly
     * because `Dropdown.init` checks `instanceof Element`, which fails across jsdom realms in unit tests.
     */
    this.dropdown_ = new Dropdown(this.input, {
      ...(hooks.container ? { container: hooks.container } : {}),
      coverTrigger: false,
      closeOnClick: false,
      onOpenStart: this.onOpenStart_,
      onOpenEnd: this.onOpenEnd_,
      onCloseStart: this.onCloseStart_,
      onCloseEnd: this.onCloseEnd_,
    });
    // Arrow keys, Enter, Escape, Tab and type-ahead run over the row model, not over the rendered rows.
    this.dropdown_._handleDropdownKeydown = this.onListKeydown_;

    if (labelEl) {
      this.input.after(labelEl);
    }

    this.list.addEventListener('click', this.onListClick_);
    this.list.addEventListener('scroll', this.onListScroll_, { passive: true });
    select.addEventListener('change', this.onSelectChange_);

    hookSelectProps_(select);
    if (typeof MutationObserver === 'function') {
      this.observer_ = new MutationObserver(this.onMutation_);
      this.observer_.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    }
  }

  get isOpen(): boolean {
    return Boolean(this.dropdown_?.isOpen);
  }

  open(): void {
    this.dropdown_?.open();
  }

  close(): void {
    this.dropdown_?.close();
  }

  destroy(): void {
    // A control destroyed while open (a change listener that re-inits its select) never reaches onCloseEnd.
    const wasOpen = this.rows_ !== null;

    this.isDestroyed_ = true;
    this.observer_?.disconnect();
    this.el.removeEventListener('change', this.onSelectChange_);
    window.removeEventListener('resize', this.onWindowResize_);
    this.cancelFrame_();
    for (const timer of this.typeTimers_) {
      clearTimeout(timer);
    }
    this.typeTimers_.clear();
    if (this.dropdown_?.isOpen) {
      // Dropdown.destroy() leaves the document click, list keydown and resize listeners of an open dropdown attached.
      this.dropdown_._removeTemporaryEventHandlers();
    }
    this.dropdown_?.destroy();
    this.dropdown_ = null;
    if (wasOpen) {
      this.hooks_.onCloseEnd?.();
    }
    this.wrapper.querySelector('.caret')?.remove();
    this.input.remove();
    this.list.remove();
    this.wrapper.before(this.el);
    this.wrapper.remove();
  }

  /** Show the selected option label(s) in the closed trigger (Materialize's `_setValueToInput`). */
  syncTrigger(): void {
    const text = this.triggerText_();

    // `.value` writes that keep the label (most of them) leave the input alone.
    if (this.input.value !== text) {
      this.input.value = text;
    }
  }

  private triggerText_(): string {
    const selected = Array.from(this.el.selectedOptions).filter((option) => !option.disabled);

    if (selected.length === 0) {
      // A first disabled option with an empty value is a "choose one" placeholder.
      const store = itemStores_.get(this.el);
      const placeholderItem = store?.items.find((item) => item.disabled);
      const placeholderOption = store ? null : this.el.querySelector<HTMLOptionElement>('option:disabled');

      if (placeholderItem?.value === '') {
        return placeholderItem.label;
      }
      if (placeholderOption?.value === '') {
        return placeholderOption.text;
      }
    }

    return selected.map((option) => option.text.trim()).join(', ');
  }

  /** Re-read the select's selection into the trigger and the rendered rows (keeps an open list open). */
  syncFromSelect(): void {
    this.syncTrigger();
    this.refreshRenderedState_();
  }

  /** The option source changed (items replaced, options added or removed, an option enabled or disabled). */
  onSourceChanged(): void {
    this.syncTrigger();
    if (!this.rows_) {
      // Materialize's lists were rebuilt (scrolled to the top) by the re-init that followed an option change.
      this.savedScrollTop_ = 0;

      return;
    }
    const hadFocus = this.list.contains(document.activeElement);
    const wasWindowed = this.isWindowed_;

    this.buildRows_();
    if (this.focused_ >= (this.rows_ as Row[]).length) {
      this.focused_ = -1;
    }
    this.resetRendered_();
    if (this.isWindowed_) {
      // New rows may hold a new widest row (the strut) or a row kind not measured yet.
      this.list.style.overflowAnchor = 'none';
      this.measureKinds_();
    } else if (wasWindowed) {
      this.strut_?.remove();
      this.strut_ = null;
      this.list.style.overflowAnchor = '';
    }
    this.render_();
    if (hadFocus) {
      const li = this.rendered_.get(this.focused_);

      (li ?? this.list).focus({ preventScroll: true });
    }
  }

  // -------------------------------------------------------------------------
  // Open / close
  // -------------------------------------------------------------------------

  private readonly onOpenStart_ = (): void => {
    this.hooks_.onOpenStart?.();
    this.focused_ = -1;
    this.cancelFrame_();
    this.needsMeasure_ = false;
    this.buildRows_();
    this.resetRendered_();
    if (this.isWindowed_) {
      // Dropdown.open() sets display:block right after this callback; show it now so rows can be measured.
      this.list.style.display = 'block';
      this.list.style.width = `${this.input.getBoundingClientRect().width}px`;
      // The spacers change height as the window moves; the window keeps the scroll position, not the browser.
      this.list.style.overflowAnchor = 'none';
      this.measureKinds_();
      this.viewTop_ = this.savedScrollTop_;
      this.render_(this.savedScrollTop_);
      this.viewportPx_ = this.list.clientHeight;
      if (this.viewportPx_ > 0) {
        this.list.scrollTop = this.savedScrollTop_;
      }
    } else {
      // A full list keeps its rows' scroll offset across opens the way Materialize's did; it is not touched here.
      this.render_();
    }
    window.addEventListener('resize', this.onWindowResize_);
  };

  /** Materialize FormSelect's `onOpenEnd`, step for step, on a list that holds the selected row at its true offset. */
  private readonly onOpenEnd_ = (): void => {
    if (!this.rows_ || this.isDestroyed_) {
      return;
    }
    if (this.isWindowed_) {
      // Placement may have cut the list's height; read it now that the open animation is over.
      this.viewportPx_ = this.list.clientHeight;
    }
    const selected = this.firstSelectedRow_();

    if (selected >= 0) {
      this.focused_ = selected;
      if (this.isWindowed_) {
        this.render_();
      }
      const li = this.rendered_.get(selected);

      if (li) {
        // Materialize set Utils.keyDown around this focus, which made its focus listener add this class.
        li.focus({ preventScroll: true });
        document.body.classList.add('keyboard-focused');
        li.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        if (this.dropdown_?.isScrollable) {
          // Materialize's arithmetic: a rect difference (relative to the current scroll) assigned as an absolute scrollTop.
          let scrollOffset = li.getBoundingClientRect().top - this.list.getBoundingClientRect().top;

          scrollOffset -= this.list.clientHeight / 2;
          this.setScrollTop_(scrollOffset);
          if (this.isWindowed_) {
            this.scheduleRender_();
          }
        }
      }
    }
    this.input.setAttribute('aria-expanded', 'true');
  };

  private readonly onCloseStart_ = (): void => {
    if (this.isWindowed_ && this.rows_) {
      this.savedScrollTop_ = this.scrollTop_();
    }
  };

  private readonly onCloseEnd_ = (): void => {
    if (this.isDestroyed_) {
      // destroy() already ran the close hook.
      return;
    }
    this.input.setAttribute('aria-expanded', 'false');
    window.removeEventListener('resize', this.onWindowResize_);
    this.cancelFrame_();
    if (!this.dropdown_?.isOpen) {
      // Drop the rows: the idle page holds none, and the next open reads the current options.
      this.rows_ = null;
      this.resetRendered_();
      this.strut_ = null;
      this.viewportPx_ = 0;
      this.list.replaceChildren();
      this.list.style.overflowAnchor = '';
    }
    this.hooks_.onCloseEnd?.();
  };

  // -------------------------------------------------------------------------
  // Row model
  // -------------------------------------------------------------------------

  private buildRows_(): void {
    const rows: Row[] = [];
    const store = itemStores_.get(this.el);
    let pos = 0;
    const pushOption = (row: Omit<Row, 'isGroup' | 'pos'>): void => {
      pos += 1;
      rows.push({ ...row, isGroup: false, pos });
    };
    const pushGroup = (label: string): void => {
      rows.push({ isGroup: true, label, html: null, value: '', disabled: false, option: null, inGroup: false, icon: null, iconClasses: null, pos: 0 });
    };

    if (store) {
      let group = '';

      for (const item of store.items) {
        const itemGroup = item.group ?? '';

        if (itemGroup !== group) {
          group = itemGroup;
          if (group) {
            pushGroup(group);
          }
        }
        pushOption({
          label: item.label,
          html: null,
          value: item.value,
          disabled: Boolean(item.disabled),
          option: null,
          inGroup: Boolean(group),
          icon: null,
          iconClasses: null,
        });
      }
    } else {
      const fromOption = (option: HTMLOptionElement, inGroup: boolean): void => {
        pushOption({
          label: option.text,
          html: option.innerHTML,
          value: option.value,
          disabled: option.disabled,
          option,
          inGroup,
          icon: option.getAttribute('data-icon'),
          iconClasses: option.getAttribute('class'),
        });
      };

      for (const child of Array.from(this.el.children)) {
        if (isOption_(child)) {
          fromOption(child, false);
        } else if (isOptGroup_(child)) {
          pushGroup(child.getAttribute('label') ?? '');
          for (const option of Array.from(child.children)) {
            if (isOption_(option)) {
              fromOption(option, true);
            }
          }
        }
      }
    }

    this.rows_ = rows;
    this.optionCount_ = pos;
    this.isWindowed_ = rows.length >= MATERIAL_SELECT_WINDOW_THRESHOLD;
    this.applyKindHeights_();
  }

  /** Rows of one kind have one height (Materialize's rows do not wrap: `.dropdown-content` is `white-space: nowrap`). */
  private rowKind_(row: Row): string {
    if (row.isGroup) {
      return 'group';
    }
    if (row.icon) {
      return 'icon';
    }

    return this.isMultiple_ && !row.disabled ? 'checkbox' : 'option';
  }

  private applyKindHeights_(): void {
    const rows = this.rows_ ?? [];

    this.heights_ = rows.map((row) => this.kindHeights_.get(this.rowKind_(row)) ?? FALLBACK_ROW_PX);
    this.rebuildOffsets_();
  }

  /**
   * Measure one row of each kind (fractional px, so 1,000 rows do not drift by rounding) and rebuild the strut.
   * Runs once per open and once after a resize; nothing is measured while scrolling.
   */
  private measureKinds_(): void {
    const rows = this.rows_ ?? [];
    const selectedValues = this.selectedValueSet_();
    const samples = new Map<string, HTMLLIElement>();

    for (let i = 0; i < rows.length && samples.size < 4; i++) {
      const kind = this.rowKind_(rows[i]);

      if (!samples.has(kind)) {
        const li = this.createRow_(i, selectedValues);

        li.removeAttribute('id');
        samples.set(kind, li);
      }
    }
    this.list.append(...samples.values());
    samples.forEach((li, kind) => {
      const h = li.getBoundingClientRect().height;

      if (h > 0) {
        this.kindHeights_.set(kind, h);
      }
    });
    const textSample = samples.get('option') ?? samples.get('checkbox') ?? null;

    this.buildStrut_(textSample?.querySelector('span') ?? null);
    for (const li of samples.values()) {
      li.remove();
    }
    this.applyKindHeights_();
  }

  /** Index of the row whose text is widest, by canvas text metrics in the rows' font; -1 without layout. */
  private widestRow_(textSpan: HTMLElement): number {
    const ctx = getMeasureContext_();

    if (!ctx) {
      return -1;
    }
    const style = getComputedStyle(textSpan);
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

    ctx.font = style.font || `${style.fontSize} ${style.fontFamily}`;
    let widest = -1;
    let widestPx = -1;

    (this.rows_ ?? []).forEach((row, index) => {
      // Grouped rows are indented 1rem (Materialize's `li.optgroup ~ li.optgroup-option`).
      const px = ctx.measureText(row.label).width + (row.inGroup ? rem : 0);

      if (px > widestPx) {
        widestPx = px;
        widest = index;
      }
    });

    return widest;
  }

  /**
   * Materialize rendered every row in a `white-space: nowrap` list, so its widest row set the list's scroll width and,
   * when wider than the list, a horizontal scrollbar that took height from the viewport. A windowed list renders a
   * few rows; this invisible, zero-height copy of the widest row gives it the same scroll width.
   */
  private buildStrut_(textSpan: HTMLElement | null): void {
    this.strut_?.remove();
    this.strut_ = null;
    if (!this.isWindowed_ || !textSpan || this.list.clientHeight === 0) {
      return;
    }
    const index = this.widestRow_(textSpan);

    if (index < 0) {
      return;
    }
    const li = this.createRow_(index);

    for (const attr of Array.from(li.attributes)) {
      if (attr.name !== 'class') {
        li.removeAttribute(attr.name);
      }
    }
    for (const el of Array.from(li.querySelectorAll('[id]'))) {
      el.removeAttribute('id');
    }
    li.classList.add('kt-select-strut');
    li.setAttribute('aria-hidden', 'true');
    li.setAttribute('inert', '');
    li.style.cssText = 'visibility:hidden;height:0;min-height:0;padding-top:0;padding-bottom:0;margin-top:0;margin-bottom:0;border-top:0;border-bottom:0;pointer-events:none;';
    this.list.prepend(li);
    this.strut_ = li;
  }

  private rebuildOffsets_(): void {
    const offsets = new Array<number>(this.heights_.length + 1);

    offsets[0] = 0;
    for (let i = 0; i < this.heights_.length; i++) {
      offsets[i + 1] = offsets[i] + this.heights_[i];
    }
    this.offsets_ = offsets;
  }

  /** Largest row index whose top is at or above `y`. */
  private indexAt_(y: number): number {
    let lo = 0;
    let hi = this.heights_.length - 1;

    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;

      if (this.offsets_[mid] <= y) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    return Math.max(0, lo);
  }

  private isRowSelected_(row: Row, selectedValues: Set<string> | null): boolean {
    return row.option ? row.option.selected : Boolean(selectedValues?.has(row.value));
  }

  private selectedValueSet_(): Set<string> | null {
    return itemStores_.has(this.el) ? new Set(Array.from(this.el.selectedOptions, (option) => option.value)) : null;
  }

  private firstSelectedRow_(): number {
    const rows = this.rows_ ?? [];
    const selectedValues = this.selectedValueSet_();

    return rows.findIndex((row) => !row.isGroup && this.isRowSelected_(row, selectedValues));
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private viewport_(): number {
    return this.viewportPx_ || Math.round(window.innerHeight * 0.4);
  }

  private scrollTop_(): number {
    return this.viewportPx_ > 0 ? this.list.scrollTop : this.viewTop_;
  }

  private setScrollTop_(y: number): void {
    this.viewTop_ = Math.max(0, y);
    this.list.scrollTop = this.viewTop_;
  }

  private rowId_(index: number): string {
    return `${this.listId_}-o${index}`;
  }

  /** One `<li>`, as Materialize's `_createAndAppendOptionWithIcon` / optgroup code built it. */
  private createRow_(index: number, selectedValues: Set<string> | null = this.selectedValueSet_()): HTMLLIElement {
    const rows = this.rows_ as Row[];
    const row = rows[index];
    const li = document.createElement('li');

    li.dataset.ktRow = index.toString();
    if (row.isGroup) {
      const childIds: string[] = [];

      // A windowed list fills this in with the rendered rows only (updateGroupOwns_).
      for (let i = index + 1; !this.isWindowed_ && i < rows.length && rows[i].inGroup; i++) {
        childIds.push(this.rowId_(i));
      }
      const groupId = `${this.listId_}-g${index}`;
      const span = document.createElement('span');

      li.classList.add('optgroup');
      li.tabIndex = -1;
      li.setAttribute('role', 'group');
      li.setAttribute('aria-labelledby', groupId);
      li.setAttribute('aria-owns', childIds.join(' '));
      span.id = groupId;
      span.setAttribute('role', 'presentation');
      span.textContent = row.label;
      li.append(span);

      return li;
    }

    li.setAttribute('role', 'option');
    if (row.disabled) {
      li.classList.add('disabled');
      li.setAttribute('aria-disabled', 'true');
    }
    if (row.inGroup) {
      li.classList.add('optgroup-option');
      li.id = this.rowId_(index);
    }
    const fill = (target: HTMLElement): void => {
      if (row.html === null) {
        target.textContent = row.label;
      } else {
        target.innerHTML = row.html;
      }
    };
    const span = document.createElement('span');

    if (this.isMultiple_ && !row.disabled) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      const text = document.createElement('span');

      checkbox.type = 'checkbox';
      fill(text);
      label.append(checkbox, text);
      span.append(label);
    } else {
      fill(span);
    }
    li.appendChild(span);
    if (row.icon) {
      const img = document.createElement('img');

      if (row.iconClasses) {
        img.classList.add(...row.iconClasses.split(' ').filter(Boolean));
      }
      img.src = row.icon;
      img.setAttribute('aria-hidden', 'true');
      li.prepend(img);
    }
    // Materialize's Dropdown gave every row without a tabindex tabindex="0".
    li.setAttribute('tabindex', '0');
    if (this.isWindowed_) {
      // Screen readers only see the rendered rows; tell them the size of the whole list.
      li.setAttribute('aria-setsize', this.optionCount_.toString());
      li.setAttribute('aria-posinset', row.pos.toString());
    }
    this.applyRowState_(li, this.isRowSelected_(row, selectedValues));

    return li;
  }

  private applyRowState_(li: HTMLLIElement, isSelected: boolean): void {
    li.classList.toggle('selected', isSelected);
    li.setAttribute('aria-selected', isSelected.toString());
    const checkbox = li.querySelector<HTMLInputElement>('input[type="checkbox"]');

    if (checkbox) {
      checkbox.checked = isSelected;
    }
  }

  private refreshRenderedState_(): void {
    const rows = this.rows_;

    if (!rows) {
      return;
    }
    const selectedValues = this.selectedValueSet_();

    this.rendered_.forEach((li, index) => {
      const row = rows[index];

      if (row && !row.isGroup) {
        this.applyRowState_(li, this.isRowSelected_(row, selectedValues));
      }
    });
  }

  private resetRendered_(): void {
    this.rendered_.clear();
    this.topSpacer_ = null;
    this.midSpacer_ = null;
    this.bottomSpacer_ = null;
  }

  private createSpacer_(): HTMLLIElement {
    const li = document.createElement('li');

    li.className = 'kt-select-spacer';
    li.tabIndex = -1;
    li.setAttribute('role', 'presentation');
    li.setAttribute('aria-hidden', 'true');
    // Inline so no stylesheet rule (min-height, hover background, padding) gives the spacer a look of its own.
    li.style.cssText = 'min-height:0;height:0;padding:0;margin:0;border:0;background:transparent;pointer-events:none;';

    return li;
  }

  private render_(top?: number): void {
    const rows = this.rows_;

    if (!rows) {
      return;
    }
    const n = rows.length;

    if (!this.isWindowed_) {
      if (this.rendered_.size !== n || this.list.children.length !== n) {
        const selectedValues = this.selectedValueSet_();
        const frag = document.createDocumentFragment();

        this.rendered_.clear();
        for (let i = 0; i < n; i++) {
          const li = this.createRow_(i, selectedValues);

          this.rendered_.set(i, li);
          frag.append(li);
        }
        this.list.replaceChildren(frag);
      }

      return;
    }

    if (!this.topSpacer_ || !this.midSpacer_ || !this.bottomSpacer_ || this.topSpacer_.parentElement !== this.list) {
      this.topSpacer_ = this.createSpacer_();
      this.midSpacer_ = this.createSpacer_();
      this.bottomSpacer_ = this.createSpacer_();
      this.rendered_.clear();
      this.list.replaceChildren(...(this.strut_ ? [this.strut_] : []), this.topSpacer_, this.midSpacer_, this.bottomSpacer_);
    }
    const y = top ?? this.scrollTop_();
    const first = Math.max(0, this.indexAt_(y) - MATERIAL_SELECT_OVERSCAN);
    const last = Math.min(n - 1, this.indexAt_(y + this.viewport_()) + MATERIAL_SELECT_OVERSCAN);
    // The focused row stays in the DOM at its true offset (as every row did in Materialize's list), so focus,
    // scrollIntoView and the arrow keys work on it while the visible window is elsewhere.
    const pin = this.focused_ >= 0 && this.focused_ < n && (this.focused_ < first || this.focused_ > last) ? this.focused_ : -1;

    this.reconcile_(first, last, pin);
    this.setSpacerHeights_(first, last, pin);
    this.updateGroupOwns_(Math.max(last, pin));
  }

  /**
   * Make the list hold exactly rows [first, last] plus `pin`, in index order between the spacers. Rendered rows are
   * never moved (moving an element drops its focus); new rows and the spacers are inserted around them.
   */
  private reconcile_(first: number, last: number, pin: number): void {
    const top = this.topSpacer_ as HTMLLIElement;
    const mid = this.midSpacer_ as HTMLLIElement;
    const bottom = this.bottomSpacer_ as HTMLLIElement;
    const isWanted = (i: number): boolean => (i >= first && i <= last) || i === pin;
    let lostFocus = false;

    this.rendered_.forEach((li, i) => {
      if (!isWanted(i)) {
        lostFocus ||= document.activeElement === li;
        li.remove();
        this.rendered_.delete(i);
      }
    });

    const order: (number | HTMLLIElement)[] = [top];
    const pushRange = (from: number, to: number): void => {
      for (let i = from; i <= to; i++) {
        order.push(i);
      }
    };

    if (pin >= 0 && pin < first) {
      order.push(pin, mid);
      pushRange(first, last);
    } else {
      pushRange(first, last);
      order.push(mid);
      if (pin > last) {
        order.push(pin);
      }
    }
    order.push(bottom);

    const isFiller = (node: ChildNode): boolean => node === top || node === mid || node === bottom || node === this.strut_;
    let selectedValues: Set<string> | null | undefined;
    let cursor: ChildNode | null = this.list.firstChild;

    if (cursor && cursor === this.strut_) {
      cursor = cursor.nextSibling;
    }
    for (const item of order) {
      if (typeof item === 'number') {
        const existing = this.rendered_.get(item);

        if (!existing) {
          selectedValues ??= this.selectedValueSet_();
          const li = this.createRow_(item, selectedValues);

          this.rendered_.set(item, li);
          this.list.insertBefore(li, cursor);
          continue;
        }
        // Spacers sitting before a kept row are put back in place when their own turn in `order` comes.
        while (cursor && cursor !== existing && isFiller(cursor)) {
          cursor = cursor.nextSibling;
        }
        if (cursor === existing) {
          cursor = existing.nextSibling;
        }
      } else if (cursor === item) {
        cursor = item.nextSibling;
      } else {
        this.list.insertBefore(item, cursor);
      }
    }
    if (lostFocus) {
      // Keep keyboard events on the list (its keydown handler) when the focused row leaves the DOM.
      this.list.focus({ preventScroll: true });
    }
  }

  private setSpacerHeights_(first: number, last: number, pin: number): void {
    const offsets = this.offsets_;
    const total = offsets[offsets.length - 1];
    let top = offsets[first];
    let mid = 0;
    let bottom = total - offsets[last + 1];

    if (pin >= 0 && pin < first) {
      top = offsets[pin];
      mid = offsets[first] - offsets[pin + 1];
    } else if (pin > last) {
      mid = offsets[pin] - offsets[last + 1];
      bottom = total - offsets[pin + 1];
    }
    const set = (spacer: HTMLLIElement | null, px: number): void => {
      const height = `${px}px`;

      if (spacer && spacer.style.height !== height) {
        spacer.style.height = height;
      }
    };

    set(this.topSpacer_, top);
    set(this.midSpacer_, mid);
    set(this.bottomSpacer_, bottom);
  }

  /** A rendered group header owns only the rendered rows of its group, so `aria-owns` never names a missing id. */
  private updateGroupOwns_(lastRendered: number): void {
    const rows = this.rows_ as Row[];

    this.rendered_.forEach((li, g) => {
      if (!rows[g].isGroup) {
        return;
      }
      const ids: string[] = [];

      for (let i = g + 1; i <= lastRendered && i < rows.length && rows[i].inGroup; i++) {
        if (this.rendered_.has(i)) {
          ids.push(this.rowId_(i));
        }
      }
      const owns = ids.join(' ');

      if (li.getAttribute('aria-owns') !== owns) {
        li.setAttribute('aria-owns', owns);
      }
    });
  }

  /** Focus a row and scroll it into view (Materialize's `_focusFocusedItem`), rendering it first when needed. */
  private focusRow_(index: number): void {
    this.focused_ = index;
    if (this.isWindowed_ && this.viewportPx_ === 0) {
      // No layout (jsdom): move the window the way scrollIntoView({ block: 'nearest' }) would.
      const top = this.offsets_[index];
      const bottom = this.offsets_[index + 1];
      const scrollTop = this.scrollTop_();
      const viewport = this.viewport_();

      if (top < scrollTop) {
        this.setScrollTop_(top);
      } else if (bottom > scrollTop + viewport) {
        this.setScrollTop_(bottom - viewport);
      }
    }
    if (this.isWindowed_) {
      this.render_();
    }
    const li = this.rendered_.get(index);

    if (!li) {
      return;
    }
    li.focus({ preventScroll: true });
    li.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }

  /** Scroll and resize render the window at most once per animation frame. */
  private scheduleRender_(): void {
    if (this.frame_ === null) {
      this.frame_ = requestAnimationFrame(this.onFrame_);
    }
  }

  private cancelFrame_(): void {
    if (this.frame_ !== null) {
      cancelAnimationFrame(this.frame_);
      this.frame_ = null;
    }
  }

  private readonly onFrame_ = (): void => {
    this.frame_ = null;
    if (!this.rows_ || !this.isWindowed_ || this.isDestroyed_) {
      return;
    }
    if (!this.needsMeasure_) {
      this.render_();

      return;
    }
    // After a resize: re-measure, and keep the first visible row where it was.
    this.needsMeasure_ = false;
    const top = this.scrollTop_();
    const anchor = this.indexAt_(top);
    const within = top - this.offsets_[anchor];

    this.measureKinds_();
    this.viewportPx_ = this.list.clientHeight;
    const nextTop = this.offsets_[anchor] + Math.min(within, this.heights_[anchor] ?? within);

    if (Math.abs(nextTop - top) > 0.5) {
      this.setScrollTop_(nextTop);
    }
    this.render_(nextTop);
  };

  // -------------------------------------------------------------------------
  // Selection and input
  // -------------------------------------------------------------------------

  private selectedKey_(): string {
    return Array.from(this.el.selectedOptions, (option) => option.value).join('\u0000');
  }

  /** Materialize's `_selectOptionElement`: select (or toggle) the row, update the trigger, fire `change`. */
  private activateRow_(index: number, e?: Event): void {
    const row = this.rows_?.[index];

    if (!row || row.isGroup) {
      return;
    }
    e?.preventDefault();
    // The live option, so an option disabled while the list is open is not picked.
    const isDisabled = row.option ? row.option.disabled : row.disabled;

    if (!isDisabled) {
      const before = this.selectedKey_();
      const store = itemStores_.get(this.el);

      if (store) {
        const current = Array.from(this.el.selectedOptions, (option) => option.value);
        let next = [row.value];

        if (this.isMultiple_) {
          next = current.includes(row.value) ? current.filter((v) => v !== row.value) : [...current, row.value];
        }
        writeSelectedValues_(this.el, store, next);
      } else if (row.option) {
        row.option.selected = this.isMultiple_ ? !row.option.selected : true;
      }
      this.syncTrigger();
      this.refreshRenderedState_();
      if (this.selectedKey_() !== before) {
        this.el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
      }
    }
    e?.stopPropagation();
    if (!this.isMultiple_) {
      this.close();
    }
  }

  private readonly onListClick_ = (e: MouseEvent): void => {
    const li = (e.target as Element | null)?.closest?.('li');

    if (!li || !this.list.contains(li) || typeof li.dataset.ktRow !== 'string') {
      return;
    }
    this.activateRow_(Number(li.dataset.ktRow), e);
  };

  private readonly onListScroll_ = (): void => {
    if (this.rows_ && this.isWindowed_) {
      this.scheduleRender_();
    }
  };

  private readonly onWindowResize_ = (): void => {
    if (this.rows_ && this.isWindowed_) {
      this.needsMeasure_ = true;
      this.scheduleRender_();
    }
  };

  private readonly onSelectChange_ = (): void => {
    this.syncTrigger();
  };

  private readonly onMutation_ = (mutations: MutationRecord[]): void => {
    let sourceChanged = false;

    for (const mutation of mutations) {
      if (mutation.type === 'attributes' && mutation.target === this.el) {
        const isDisabled = this.el.disabled;

        this.wrapper.classList.toggle('disabled', isDisabled);
        this.input.disabled = isDisabled;
        if (isDisabled && this.isOpen) {
          this.close();
        }
      } else if (!itemStores_.has(this.el)) {
        // Options added or removed, or an option or group enabled or disabled.
        sourceChanged = true;
      }
    }
    if (sourceChanged) {
      this.onSourceChanged();
    } else {
      this.syncTrigger();
    }
  };

  /**
   * Replaces Dropdown's `_handleDropdownKeydown` (which Dropdown attaches to the list while it is open) and keeps its
   * behaviour, over the row model instead of the rendered rows.
   */
  private readonly onListKeydown_ = (e: KeyboardEvent): void => {
    const rows = this.rows_;

    if (!rows) {
      return;
    }
    const target = e.target as HTMLElement | null;
    const rowLi = target?.closest?.('li');
    const rowIndex = rowLi && this.list.contains(rowLi) && typeof rowLi.dataset.ktRow === 'string' ? Number(rowLi.dataset.ktRow) : -1;

    // Materialize bound Space/Enter on each option row and stopped the event there.
    // While a type-ahead query is in progress Space is part of it, not a pick.
    const isQuerySpace = e.key === ' ' && this.typeQuery_ !== '' && !e.ctrlKey && !e.metaKey && !e.altKey;

    if ((e.key === ' ' || e.key === 'Enter') && !isQuerySpace && rowIndex >= 0 && !rows[rowIndex].isGroup) {
      this.activateRow_(rowIndex, e);

      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      this.close();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Down' || e.key === 'Up') && this.isOpen) {
      e.preventDefault();
      const direction = e.key === 'ArrowDown' || e.key === 'Down' ? 1 : -1;

      // Group headers have tabindex -1, which Materialize's arrow keys skip; disabled rows are visited.
      for (let i = this.focused_ + direction; i >= 0 && i < rows.length; i += direction) {
        if (!rows[i].isGroup) {
          this.rendered_.get(this.focused_)?.classList.remove('active');
          this.focusRow_(i);
          break;
        }
      }
    } else if (e.key === 'Enter' && this.isOpen) {
      if (this.focused_ >= 0) {
        this.activateRow_(this.focused_);
      }
    } else if ((e.key === 'Escape' || e.key === 'Esc') && this.isOpen) {
      e.preventDefault();
      this.close();
    }
    // Home, End, PageUp and PageDown are not handled (nor prevented): the browser scrolls the list, as before.

    /*
     * Type-ahead: a single printable character (any script; not a key name such as "Shift" or "F5", not with Ctrl,
     * Meta or Alt unless AltGr produced it) is appended to the query, which is cleared one second after the last
     * character. The first row (group headers and disabled rows included) whose text starts with the query,
     * compared with `toLocaleLowerCase()`, is focused, not picked.
     */
    if (this.isTypeAheadKey_(e, isQuerySpace)) {
      if (isQuerySpace) {
        e.preventDefault();
      }
      this.typeQuery_ += e.key.toLocaleLowerCase();
      const query = this.typeQuery_;
      const match = rows.findIndex((row) => rowText_(row).startsWith(query));

      if (match >= 0) {
        this.focusRow_(match);
      }
      this.typeTimers_.forEach((t) => clearTimeout(t));
      this.typeTimers_.clear();
      const timer = setTimeout(() => {
        this.typeTimers_.delete(timer);
        this.typeQuery_ = '';
      }, TYPE_AHEAD_RESET_MS);

      this.typeTimers_.add(timer);
    }
  };

  private isTypeAheadKey_(e: KeyboardEvent, isQuerySpace: boolean): boolean {
    if (e.isComposing || e.metaKey) {
      return false;
    }
    const isAltGr = typeof e.getModifierState === 'function' && e.getModifierState('AltGraph');

    if ((e.ctrlKey || e.altKey) && !isAltGr) {
      return false;
    }
    if (isQuerySpace) {
      return true;
    }

    return [...e.key].length === 1 && TYPE_AHEAD_CHAR_.test(e.key);
  }
}

/**
 * (Re)initialize the styled dropdown for a single `<select>`.
 *
 * Destroys any existing control first, so calling it twice never stacks a second wrapper. The closed control follows
 * `select.value` / `selectedIndex` writes, `change` events, option changes and the `disabled` attribute by itself;
 * calling this after such changes is still safe.
 */
export function refreshMaterialSelect(select: HTMLSelectElement): void {
  restoreSelectLabel_(select);
  instances_.get(select)?.destroy();
  instances_.delete(select);

  if (!isMaterializeAvailable_() || select.classList.contains('browser-default')) {
    return;
  }

  /*
   * A select inside a scrolling container (a wide table in a side menu) would have its open list clipped by that
   * container. Mark the container `data-select-container="body"` and the list is attached to <body> instead (#266).
   */
  const attachToBody = Boolean(select.closest('[data-select-container="body"]'));

  const instance = new KtMaterialSelect(select, {
    ...(attachToBody ? { container: getSelectPortal_() } : {}),
    /*
     * Promote the enclosing v13 section card to its own stacking context for as long as this dropdown is open
     * (open-START through close-fade END), so the popup paints over later sibling cards. This replaces a CSS
     * `.kt-section:has(.dropdown-content[style*="display: block"])` rule: a `:has()` matching on the `style`
     * attribute forces Chrome to re-run a full-document style recalc on EVERY style-attribute mutation anywhere on
     * the page - i.e. every animation frame, since the timeline playhead moves each frame - which tanks the frame
     * rate. Keying the promotion off these open/close callbacks plus a plain class keeps invalidation scoped. See
     * `.kt-section.kt-dropdown-open` in menu-v13.css.
     */
    onOpenStart: () => {
      select.closest('.kt-section')?.classList.add('kt-dropdown-open');
      // Lift this select's own field(s) above later tooltipped rows (see `.kt-select-open`).
      setSelectFieldsOpen_(select, true);
    },
    onCloseEnd: () => {
      select.closest('.kt-section')?.classList.remove('kt-dropdown-open');
      setSelectFieldsOpen_(select, false);
    },
  });

  instances_.set(select, instance);

  // Re-sync checkbox visuals after every change, including option.selected writes made by change listeners.
  if (select.multiple && !select.dataset.ktMultiWired) {
    select.dataset.ktMultiWired = '1';
    select.addEventListener('change', () => syncMaterialSelect(select));
  }
}

/**
 * Sync a select's styled UI (row checkboxes, selected classes, trigger text) to the native select's state without
 * rebuilding - unlike {@link refreshMaterialSelect}, this keeps an open dropdown open.
 */
export function syncMaterialSelect(select: HTMLSelectElement): void {
  instances_.get(select)?.syncFromSelect();
}

/** The styled control of a select, or undefined when it has none (tests, programmatic open and close). */
export function getMaterialSelectControl(select: HTMLSelectElement): Pick<KtMaterialSelect, 'open' | 'close' | 'isOpen' | 'input' | 'list' | 'wrapper'> | undefined {
  return instances_.get(select);
}

/**
 * (Re)initialize every styled `<select>` inside `root`.
 *
 * Targeted replacement for Materialize's `AutoInit()`; scope `root` to the menu or dialog that actually changed.
 */
export function initMaterialSelects(root: ParentNode = document.body): void {
  root.querySelectorAll<HTMLSelectElement>('select:not(.browser-default):not(.no-autoinit)').forEach((select) => {
    refreshMaterialSelect(select);
  });
}
