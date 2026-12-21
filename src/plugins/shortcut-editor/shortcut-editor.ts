import {
  applyOverride,
  EventBus,
  EventBusEvent,
  getEl,
  html,
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  type IKeyboardShortcut,
  type ISideMenuConfig,
  KeepTrackPlugin,
  KeyboardShortcutRegistry,
  MenuMode,
  overrideFromEvent,
  type RegisteredShortcut,
  resetAllShortcutOverrides,
  resetShortcutOverride,
  ShortcutOverrides,
  setShortcutOverride,
  t7e,
} from '@keeptrack/plugin-api';
import keyboardPng from '@public/img/icons/key-visualizer.png';
import './shortcut-editor.css';

type T7eKey = Parameters<typeof t7e>[0];

const l = (key: string, options?: Record<string, unknown>): string => t7e(`plugins.ShortcutEditor.${key}` as T7eKey, options);

const escapeHtml = (text: string): string => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

/** "BestPass" -> "Best Pass"; plugin ids are the only plugin name the registry has. */
export const prettyPluginName = (pluginId: string): string =>
  pluginId
    .replace(/Plugin$/u, '')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2');

/** The display name of a shortcut row: its description, else its plugin's name. */
export const shortcutName = (entry: RegisteredShortcut): string => entry.shortcut.description || prettyPluginName(entry.pluginId);

/** Rows whose name, plugin or key combo contains every word of the query (case-insensitive). */
export const filterShortcuts = (entries: readonly RegisteredShortcut[], query: string): RegisteredShortcut[] => {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);

  if (words.length === 0) {
    return [...entries];
  }

  return entries.filter((entry) => {
    const combo = KeyboardShortcutRegistry.formatShortcut(entry.shortcut).toLowerCase();
    const haystack = `${shortcutName(entry)} ${prettyPluginName(entry.pluginId)} ${entry.pluginId} ${combo}`.toLowerCase();

    return words.every((word) => haystack.includes(word));
  });
};

/**
 * Keyboard shortcut editor: lists every shortcut in the KeyboardShortcutRegistry and lets the user
 * rebind it. Rebinds are stored per account (ShortcutOverrides) and applied at dispatch time by
 * KeyboardComponent. A combo that another shortcut already owns is refused, naming the owner.
 */
export class ShortcutEditor extends KeepTrackPlugin {
  readonly id = 'ShortcutEditor';
  dependencies_: string[] = [];

  private query_ = '';
  private capturingId_: string | null = null;
  private message_ = '';
  /** Set once the panel was first opened: a binding changed elsewhere (an account sync) refreshes the rows on screen. */
  private unsubscribeOverrides_: (() => void) | null = null;
  private readonly onCaptureKey_ = (event: KeyboardEvent): void => this.handleCaptureKey(event);

  /** Window blur or a hidden tab ends a capture: the key would otherwise be swallowed on return. */
  private readonly onCaptureAbort_ = (event: Event): void => {
    if (event.type === 'blur' || document.visibilityState === 'hidden') {
      this.cancelCapture_();
    }
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'shortcut-editor-bottom-icon',
      label: l('bottomIconLabel'),
      image: keyboardPng,
      menuMode: [MenuMode.SETTINGS, MenuMode.ALL],
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    // Ctrl+Alt+K ("keyboard"): no other plugin binds an Alt chord, and Shift+K is KTOC notices.
    return [{ key: 'k', code: 'KeyK', ctrl: true, alt: true, shift: false, description: l('shortcutDescription'), callback: () => this.bottomMenuClicked() }];
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'shortcut-editor-menu',
      title: l('title'),
      html: html`
        <div id="shortcut-editor-menu" class="side-menu-parent start-hidden kt-ui-v13">
          <div class="side-menu" style="scrollbar-gutter: stable;">
            <div class="kt-menu-body">
              <section class="kt-section">
                <div class="kt-section-label">${l('title')}</div>
                <input id="shortcut-editor-search" class="se-search" type="search" autocomplete="off" placeholder="${l('searchPlaceholder')}" aria-label="${l('searchPlaceholder')}" />
                <div class="se-toolbar">
                  <span id="shortcut-editor-count"></span>
                  <button id="shortcut-editor-reset-all" class="se-reset" type="button">${l('resetAll')}</button>
                </div>
                <div id="shortcut-editor-message" class="se-message" role="status"></div>
                <div id="shortcut-editor-list"></div>
              </section>
            </div>
          </div>
        </div>
      `,
      dragOptions: { isDraggable: true, minWidth: 380, maxWidth: 560 },
    };
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'ShortcutEditor.open',
        label: l('commandPalette.open'),
        category: 'Settings',
        keywords: ['keyboard', 'shortcuts', 'keys', 'rebind', 'hotkeys', 'bindings'],
        callback: () => this.openSideMenu(),
      },
    ];
  }

  onSideMenuOpen(): void {
    this.unsubscribeOverrides_ ??= ShortcutOverrides.onChange(() => this.refreshRows_());
    this.cancelCapture_();
    this.setMessage_('');
    this.render_();
  }

  /** Closing the menu (close button, another menu, the palette) ends a key capture in progress. */
  onBottomIconDeselect(): void {
    this.cancelCapture_();
  }

  closeSideMenu(): void {
    this.cancelCapture_();
    super.closeSideMenu();
  }

  addJs(): void {
    super.addJs();
    this.bindUi_();
  }

  /** Start listening for the combo to bind to a shortcut; the next non-modifier key press is the answer. */
  startCapture(id: string): void {
    this.cancelCapture_();
    this.capturingId_ = id;
    this.setMessage_(l('pressKey'));
    window.addEventListener('keydown', this.onCaptureKey_, true);
    window.addEventListener('blur', this.onCaptureAbort_);
    document.addEventListener('visibilitychange', this.onCaptureAbort_);
    this.render_();
  }

  /** Handle one key press while capturing. Escape cancels; a taken combo is refused with the owner named. */
  handleCaptureKey(event: KeyboardEvent): void {
    if (this.capturingId_ === null) {
      return;
    }

    // Nothing else may react to the key being captured.
    event.preventDefault();
    event.stopImmediatePropagation();

    if (event.key === 'Escape') {
      this.cancelCapture_();
      this.setMessage_('');
      this.render_();

      return;
    }

    const override = overrideFromEvent(event);

    if (!override) {
      return; // a bare modifier; wait for the real key
    }

    this.rebind(this.capturingId_, override);
  }

  /** Bind a shortcut to a new combo. Returns false (and says why) when another shortcut owns the combo. */
  rebind(id: string, override: NonNullable<ReturnType<typeof overrideFromEvent>>): boolean {
    const target = this.findEntry_(id);

    if (!target) {
      return false;
    }

    const candidate = applyOverride(target.defaultShortcut ?? target.shortcut, override);
    const owner = KeyboardShortcutRegistry.findOwner(candidate, id);

    if (owner) {
      this.setMessage_(l('conflict', { combo: KeyboardShortcutRegistry.formatShortcut(candidate), owner: shortcutName(owner) }));
      this.render_();

      return false;
    }

    setShortcutOverride(this.scope_, id, override);
    this.cancelCapture_();
    this.setMessage_('');
    this.render_();

    return true;
  }

  resetShortcut(id: string): void {
    resetShortcutOverride(this.scope_, id);
    this.setMessage_('');
    this.render_();
  }

  resetAll(): void {
    resetAllShortcutOverrides(this.scope_);
    this.setMessage_('');
    this.render_();
  }

  setQuery(query: string): void {
    this.query_ = query;
    this.render_();
  }

  private bindUi_(): void {
    // The menu HTML exists once the base plugin's addHtml has run; bind after the UI is final.
    const bind = (): void => {
      getEl('shortcut-editor-search', true)?.addEventListener('input', (e) => this.setQuery((e.target as HTMLInputElement).value));
      getEl('shortcut-editor-reset-all', true)?.addEventListener('click', () => this.resetAll());
      getEl('shortcut-editor-list', true)?.addEventListener('click', (e) => this.onListClick_(e));
    };

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, bind);
  }

  private onListClick_(e: Event): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-se-action]');
    const id = target?.dataset.seId;

    if (!target || !id) {
      return;
    }
    if (target.dataset.seAction === 'capture') {
      this.startCapture(id);
    } else if (target.dataset.seAction === 'reset') {
      this.resetShortcut(id);
    }
  }

  private findEntry_(id: string): RegisteredShortcut | undefined {
    return KeyboardShortcutRegistry.getAllForDisplay().find((entry) => entry.id === id);
  }

  private cancelCapture_(): void {
    window.removeEventListener('keydown', this.onCaptureKey_, true);
    window.removeEventListener('blur', this.onCaptureAbort_);
    document.removeEventListener('visibilitychange', this.onCaptureAbort_);
    const wasCapturing = this.capturingId_ !== null;

    this.capturingId_ = null;
    if (wasCapturing) {
      this.setMessage_('');
      this.render_();
    }
  }

  private setMessage_(text: string): void {
    this.message_ = text;
    const el = getEl('shortcut-editor-message', true);

    if (el) {
      el.textContent = text;
    }
  }

  /**
   * Show the current bindings in the rows already on screen, without rebuilding them: the row being captured stays as
   * it is, and focus stays where it was. Rebuilds the list when the rows on screen are not the current rows.
   */
  private refreshRows_(): void {
    const list = getEl('shortcut-editor-list', true);

    if (!list) {
      return;
    }
    const rows = filterShortcuts(KeyboardShortcutRegistry.getAllForDisplay(), this.query_);
    const shown = [...list.querySelectorAll<HTMLElement>('[data-se-row]')];

    if (shown.length !== rows.length || shown.some((el, i) => el.dataset.seRow !== (rows[i].id ?? ''))) {
      this.render_();

      return;
    }

    rows.forEach((entry, i) => {
      const controls = shown[i].querySelector<HTMLElement>('.se-controls');
      const combo = controls?.querySelector<HTMLButtonElement>('.se-combo');

      if (entry.id === this.capturingId_ || !controls || !combo) {
        return;
      }
      const state = this.rowState_(entry);

      combo.textContent = state.combo;
      combo.title = state.title;
      combo.className = state.classes;
      const reset = controls.querySelector('.se-reset');

      if (reset && !state.isChanged) {
        reset.remove();
      } else if (!reset && state.isChanged) {
        const button = document.createElement('button');

        button.className = 'se-reset';
        button.type = 'button';
        button.dataset.seAction = 'reset';
        button.dataset.seId = entry.id ?? '';
        button.textContent = l('reset');
        controls.insertBefore(button, combo);
      }
    });
  }

  /** What a row shows for its shortcut: the combo (or the capture prompt), its classes and its tooltip. */
  private rowState_(entry: RegisteredShortcut): { combo: string; classes: string; title: string; isChanged: boolean } {
    const isChanged = entry.defaultShortcut !== undefined;
    const isCapturing = this.capturingId_ === entry.id;
    const combo = isCapturing ? l('capturing') : KeyboardShortcutRegistry.formatShortcut(entry.shortcut);
    const classes = ['se-combo', isChanged ? 'se-changed' : '', isCapturing ? 'se-capturing' : ''].filter(Boolean).join(' ');
    let title = l('rebindTooltip');

    if (entry.isInfoOnly === true) {
      title = l('fixedTooltip');
    } else if (entry.defaultShortcut) {
      title = l('changedTooltip', { default: KeyboardShortcutRegistry.formatShortcut(entry.defaultShortcut) });
    }

    return { combo, classes, title, isChanged };
  }

  /** Rebuild the list. Runs on open and on user actions only, never per frame. */
  private render_(): void {
    const list = getEl('shortcut-editor-list', true);

    if (!list) {
      return;
    }

    const all = KeyboardShortcutRegistry.getAllForDisplay();
    const rows = filterShortcuts(all, this.query_);
    const messageEl = getEl('shortcut-editor-message', true);
    const countEl = getEl('shortcut-editor-count', true);

    if (messageEl) {
      messageEl.textContent = this.message_;
    }
    if (countEl) {
      countEl.textContent = l('count', { shown: rows.length, total: all.length });
    }

    list.innerHTML = rows.length === 0 ? `<div class="se-empty">${escapeHtml(l('noResults'))}</div>` : rows.map((entry) => this.rowHtml_(entry)).join('');
  }

  private rowHtml_(entry: RegisteredShortcut): string {
    const id = escapeHtml(entry.id ?? '');
    const isFixed = entry.isInfoOnly === true;
    const { combo, classes, title, isChanged } = this.rowState_(entry);
    const resetBtn = isChanged ? `<button class="se-reset" type="button" data-se-action="reset" data-se-id="${id}">${escapeHtml(l('reset'))}</button>` : '';

    return `
      <div class="se-row" data-se-row="${id}">
        <div class="se-name">${escapeHtml(shortcutName(entry))}</div>
        <div class="se-plugin">${escapeHtml(prettyPluginName(entry.pluginId))}</div>
        <div class="se-controls">
          ${resetBtn}
          <button class="${classes}" type="button" title="${escapeHtml(title)}" data-se-action="capture" data-se-id="${id}"${isFixed ? ' disabled' : ''}>${escapeHtml(combo)}</button>
        </div>
      </div>`;
  }
}
