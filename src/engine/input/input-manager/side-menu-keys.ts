import { ServiceLocator } from '@app/engine/core/service-locator';

const TEXT_ENTRY = 'input:not([type="hidden"]), select, textarea, [contenteditable]:not([contenteditable="false"])';
const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
/** The drawer row or bottom icon of the plugin whose menu is open. */
const SELECTED_OPENER = '.drawer-item.active, .bmenu-item.bmenu-item-selected';

/**
 * Keyboard use of side menus: Tab goes into the open menu, Escape closes it.
 * A settings panel next to the menu closes first, then the menu.
 */
export class SideMenuKeys {
  /** The menu that owns the Escape press in progress. Read before other handlers can close things. */
  private pendingEscape_: { evt: KeyboardEvent; menu: HTMLElement } | null = null;
  /** Gets focus back when the menu closes with focus inside it. */
  private returnFocus_: HTMLElement | null = null;

  /** @param isBlocked True while something above the menus (a dialog, the drawer, the right-click menu) owns the keyboard. */
  constructor(private readonly isBlocked: () => boolean) {}

  /** The open menu, or the settings panel next to it when that is open too. */
  static topMenu(): HTMLElement | null {
    // The slide helpers set display to block when a menu opens and add inert when it closes.
    const open = Array.from(document.querySelectorAll<HTMLElement>('.side-menu-parent')).filter((el) => el.style.display === 'block' && !el.hasAttribute('inert'));

    return open.find((el) => el.id.endsWith('-secondary')) ?? open[0] ?? null;
  }

  /** Capture phase. Returns true when a side menu owns this Escape, so the selection stays. */
  claimEscape(evt: KeyboardEvent): boolean {
    this.pendingEscape_ = null;

    const menu = SideMenuKeys.topMenu();

    if (!menu || this.isBlocked()) {
      return false;
    }

    const target = evt.target instanceof Element ? evt.target : null;

    // A small popover menu, or a text field outside the menu, keeps its own Escape.
    if (target?.closest('[role="menu"]') || (target?.closest(TEXT_ENTRY) && !target.closest('.side-menu-parent'))) {
      return false;
    }
    this.pendingEscape_ = { evt, menu };

    return true;
  }

  /** Bubble phase. Closes the claimed menu unless a control in it (such as an open dropdown) used the press. */
  finishEscape(evt: KeyboardEvent): void {
    // A press that never got here (a control stopped it) must not count for the next one.
    const menu = this.pendingEscape_?.evt === evt ? this.pendingEscape_.menu : null;

    if (!menu || evt.defaultPrevented || SideMenuKeys.topMenu() !== menu) {
      return;
    }
    evt.preventDefault();
    this.close_(menu);
  }

  /** Capture phase. Tab from the scene, or from the icon that opened the menu, goes to the first control of the menu. */
  enterOnTab(evt: KeyboardEvent): void {
    if (evt.key !== 'Tab' || evt.defaultPrevented || evt.shiftKey || evt.ctrlKey || evt.altKey || evt.metaKey) {
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    const isOnScene = !active || active === document.body || active.matches('canvas');
    const opener = active?.closest<HTMLElement>(SELECTED_OPENER) ?? null;

    if (!isOnScene && !opener) {
      return;
    }

    const menu = SideMenuKeys.topMenu();
    const first = menu && !this.isBlocked() ? SideMenuKeys.firstControl_(menu) : null;

    if (!first) {
      return;
    }
    // The drawer uses the same key on the scene; it skips a press that is already handled.
    evt.preventDefault();
    this.returnFocus_ = opener;
    first.focus({ preventScroll: true });
  }

  private static firstControl_(menu: HTMLElement): HTMLElement | null {
    return (
      Array.from(menu.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
        (el) => !el.hidden && !el.matches(':disabled') && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true }))
      ) ?? null
    );
  }

  private close_(menu: HTMLElement): void {
    const hadFocus = menu.contains(document.activeElement);
    const settingsClose = menu.id.endsWith('-secondary') ? document.getElementById(`${menu.id}-close-btn`) : null;

    if (settingsClose) {
      settingsClose.click();
      if (hadFocus) {
        document.getElementById(`${menu.id}-btn`)?.focus({ preventScroll: true });
      }

      return;
    }

    if (hadFocus) {
      // Without this, keys keep going to a control that is no longer on screen.
      (document.activeElement as HTMLElement | null)?.blur();
    }
    ServiceLocator.getUiManager().hideSideMenus();
    if (hadFocus && this.returnFocus_?.isConnected) {
      this.returnFocus_.focus({ preventScroll: true });
    }
    this.returnFocus_ = null;
  }
}
