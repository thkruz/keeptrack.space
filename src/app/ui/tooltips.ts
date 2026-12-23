import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { sanitizeTooltipHtml } from '@app/engine/utils/sanitize-tooltip-html';

/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

export interface SideTooltipRects {
  /** Side menu rect (viewport coordinates). */
  menu: { right: number };
  target: { top: number; bottom: number; height: number };
  tip: { width: number; height: number };
  viewport: { width: number; height: number };
  scrollY: number;
}

/**
 * Places a body-level tooltip beside a side menu (never inside it, so the menu's overflow cannot clip it), vertically
 * centred on the target; when there is no room beside the menu (phones) it drops below the target, flipping above when
 * the bottom edge would be crossed. The result is always clamped inside the viewport (#488).
 */
export const computeSideTooltipPlacement = ({ menu, target, tip, viewport, scrollY }: SideTooltipRects): { left: number; top: number } => {
  const margin = 8;
  const clampTop = (t: number) => Math.max(margin + scrollY, Math.min(t, viewport.height + scrollY - tip.height - margin));
  const clampLeft = (l: number) => Math.max(margin, Math.min(l, viewport.width - tip.width - margin));

  if (menu.right + margin + tip.width + margin <= viewport.width) {
    return { left: menu.right + margin, top: clampTop(target.top + scrollY + target.height / 2 - tip.height / 2) };
  }

  let top = target.bottom + scrollY + margin;

  if (top + tip.height + margin > viewport.height + scrollY) {
    top = target.top + scrollY - tip.height - margin;
  }

  return { left: clampLeft(margin), top: clampTop(top) };
};

interface TooltipHandlerState {
  isHovered: boolean;
  handledByTouch: boolean;
}

interface TooltipPosition {
  left: number;
  top: number;
}

interface TooltipPlacementContext {
  targetEl: HTMLElement;
  tooltipRect: DOMRect;
  targetRect: DOMRect;
  viewportWidth: number;
  viewportHeight: number;
}

/** The tooltip bubble shared by every kt-tooltip target. TooltipsPlugin only starts it. */
export class Tooltips {
  private static instance_: Tooltips | null = null;

  static getInstance(): Tooltips {
    Tooltips.instance_ ??= new Tooltips();

    return Tooltips.instance_;
  }

  /** Test helper: drop the singleton. */
  static reset(): void {
    Tooltips.instance_?.uninstall_();
    Tooltips.instance_ = null;
  }

  private isVisible_ = false;
  private showTimer_: ReturnType<typeof setTimeout> | null = null;
  tooltipTag = 'kt-tooltip';
  /** Attribute that opts a target into tap-to-toggle on touch devices. */
  tapAttr = 'kt-tooltip-tap';
  private shownFor_: HTMLElement | null = null;
  /** True while keyboard was the last input; a focused control only keeps its tooltip then (#422). */
  private lastInputWasKeyboard_ = false;
  private readonly wired_ = new WeakSet<HTMLElement>();
  private isInstalled_ = false;
  private readonly docListeners_: [string, EventListener, boolean | undefined][] = [];

  private static readonly SHOW_DELAY_ = 150;
  private static readonly WATCH_INTERVAL_ = 400;
  /** The element the visible tooltip belongs to, so a watchdog can clear it when that element stops being hovered or shown (#287). */
  private activeTarget_: HTMLElement | null = null;
  private watchTimer_: ReturnType<typeof setInterval> | null = null;
  /**
   * Watches the visible tooltip's target for kt-tooltip changes. Values like the info box's stored-digit tooltips are
   * rewritten in place when the selection changes while the pointer stays still; no mouseenter fires, so without this
   * the bubble kept the previous object's value (#354).
   */
  private attrObserver_: MutationObserver | null = null;

  /** Registers the document-level listeners and the bubble element; call once at boot. */
  install(): void {
    if (this.isInstalled_) {
      return;
    }
    this.isInstalled_ = true;
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.ensureTooltipDiv_();
    });

    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      this.initTooltips();
    });

    /*
     * Targets rendered after onKeepTrackReady (sat info box circles, menus built on demand) were never wired.
     * Wire them on first pointer contact; capture phase so the listeners exist before the target's own phase.
     */
    const wireLate = (e: Event) => {
      this.wireLate_(e);
    };

    this.listen_(
      'pointerdown',
      (e: Event) => {
        this.lastInputWasKeyboard_ = false;
        // Touch fires pointerup before any mouseover, so wire the target now or the first tap shows nothing (#488)
        wireLate(e);
      },
      true
    );
    this.listen_(
      'keydown',
      () => {
        this.lastInputWasKeyboard_ = true;
      },
      true
    );
    this.listen_('pointerdown', wireLate, true);
    // #480: the pointer left the hovered target but its own mouseleave never ran (target re-laid out under the bubble,
    // listener wired mid-hover). A document-level mouseout is the backstop for hover-shown bubbles.
    this.listen_(
      'mouseout',
      (e: Event) => {
        this.onDocumentMouseOut_(e as MouseEvent);
      },
      true
    );
    this.listen_('mouseover', wireLate, true);

    // A tap-shown tooltip stays until the next tap elsewhere
    this.listen_('pointerdown', (e: Event) => {
      this.onTapAway_(e as PointerEvent);
    });
  }

  private listen_(type: string, fn: EventListener, capture?: boolean): void {
    document.addEventListener(type, fn, capture);
    this.docListeners_.push([type, fn, capture]);
  }

  private uninstall_(): void {
    for (const [type, fn, capture] of this.docListeners_) {
      document.removeEventListener(type, fn, capture);
    }
    this.docListeners_.length = 0;
    this.isInstalled_ = false;
  }

  private wireLate_(e: Event): void {
    const target = e.target as Element | null;
    const el = typeof target?.closest === 'function' ? (target.closest(`[${this.tooltipTag}]`) as HTMLElement | null) : null;

    if (el && !this.wired_.has(el) && el.getAttribute(this.tooltipTag)) {
      this.createTooltip(el);
    }
  }

  private onDocumentMouseOut_(e: MouseEvent): void {
    const target = this.activeTarget_;

    if (!target || target === this.shownFor_ || !this.isVisible_) {
      return;
    }
    if (this.isPointerMovingWithin_(target, e.relatedTarget as Node | null)) {
      return;
    }
    if (e.target instanceof Node && target.contains(e.target)) {
      this.hideTooltip();
      this.isVisible_ = false;
    }
  }

  /** True when the pointer went to the target itself, one of its children, or the bubble. */
  private isPointerMovingWithin_(target: HTMLElement, to: Node | null): boolean {
    return !!to && (target.contains(to) || !!document.getElementById('tooltip')?.contains(to));
  }

  private onTapAway_(e: PointerEvent): void {
    if (this.shownFor_ && !this.shownFor_.contains(e.target as Node | null)) {
      this.hideTooltip();
      this.isVisible_ = false;
      this.shownFor_ = null;
    }
  }

  initTooltips(): void {
    // Search the entire dom tree for kt-tooltip attributes
    const elements = document.querySelectorAll(`[${this.tooltipTag}]`);

    elements.forEach((el) => {
      const text = el.getAttribute(this.tooltipTag);

      if (!text) {
        errorManagerInstance.warn(t7e('plugins.Tooltips.errorMsgs.missingAttribute'));

        return;
      }

      this.createTooltip(el as HTMLElement);
    });
  }

  createTooltip(el: HTMLElement | string): void {
    if (!this.isInstalled_) {
      return;
    }
    if (typeof el === 'string') {
      el = getEl(el) as HTMLElement;
    }

    if (!el) {
      errorManagerInstance.warn(t7e('plugins.Tooltips.errorMsgs.missingElement'));

      return;
    }

    if (this.wired_.has(el)) {
      return;
    }
    this.wired_.add(el);

    const state: TooltipHandlerState = { isHovered: false, handledByTouch: false };

    el.addEventListener('mouseenter', () => {
      this.onMouseEnter_(el, state);
    });

    el.addEventListener('mouseleave', () => {
      state.isHovered = false;
      this.onTargetLeft_(el);
    });

    // Keyboard users reach tooltipped controls with Tab: show on keyboard focus, hide on blur.
    el.addEventListener('focus', () => {
      this.onFocus_(el);
    });
    el.addEventListener('blur', () => {
      this.onTargetLeft_(el);
    });

    /*
     * Clicking a tooltipped control usually toggles UI that hides or replaces the
     * target (e.g. a drawer item closing the drawer); no mouseleave fires for an
     * element hidden under the cursor, which left the tooltip stuck on screen.
     */
    /*
     * Touch has no hover: a tap on a tap-to-toggle target (info circles) shows its tooltip and a second tap hides it.
     * The toggle runs on pointerup so it does not depend on the emulated mouse events a touch screen sends afterwards
     * (mouseenter would otherwise race the click); the click that follows is swallowed.
     */
    el.addEventListener('pointerup', (e: PointerEvent) => {
      if (e.pointerType === 'touch' && el.hasAttribute(this.tapAttr)) {
        state.handledByTouch = true;
        this.toggleForTouch_(el);
      }
    });
    // Tap-to-toggle targets toggle on click for any pointer type (phone harnesses and hybrid devices send mouse events)
    el.addEventListener('click', (e: MouseEvent) => {
      this.onClick_(el, state, e);
    });

    el.style.cursor = 'pointer';
  }

  /**
   * mouseleave or blur. A touch tap fires both on the previously tapped element just after the new target's tip opens, so
   * only the element that owns a tap-shown tip may close it (#663).
   */
  private onTargetLeft_(el: HTMLElement): void {
    if (this.shownFor_ && this.shownFor_ !== el) {
      return;
    }
    this.dismiss_();
  }

  private dismiss_(): void {
    if (this.showTimer_) {
      clearTimeout(this.showTimer_);
      this.showTimer_ = null;
    }
    this.hideTooltip();
    this.isVisible_ = false;
    this.shownFor_ = null;
  }

  private onMouseEnter_(el: HTMLElement, state: TooltipHandlerState): void {
    // Touch screens emulate mouseenter after a tap, and again when a menu opens under the last tap position; hover
    // tooltips would then stick over neighbouring labels (#217, #663). Tap-to-toggle targets show on tap instead.
    if (typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches) {
      return;
    }

    state.isHovered = true;

    // A pending show for another element would otherwise leak through the shared timer
    if (this.showTimer_) {
      clearTimeout(this.showTimer_);
      this.showTimer_ = null;
    }

    if (this.isVisible_) {
      return;
    }

    const text = el.getAttribute(this.tooltipTag) ?? '';

    // Targets may drop their tooltip text while registered (e.g. a summary that only needs one when truncated).
    if (!text) {
      return;
    }

    // Delay showing tooltip to avoid flicker on fast mouse movement
    this.showTimer_ = setTimeout(() => {
      this.onShowDelayElapsed_(el, state);
    }, Tooltips.SHOW_DELAY_);
  }

  private onShowDelayElapsed_(el: HTMLElement, state: TooltipHandlerState): void {
    this.showTimer_ = null;

    // The target may be gone or no longer hovered by the time the delay elapses
    if (!state.isHovered || !el.isConnected) {
      return;
    }
    // Read the text again: the selection may have changed during the delay (#354)
    const currentText = el.getAttribute(this.tooltipTag) ?? '';

    if (!currentText) {
      return;
    }

    this.showTooltip(el, currentText);
    this.isVisible_ = true;
  }

  private onFocus_(el: HTMLElement): void {
    const text = el.getAttribute(this.tooltipTag) ?? '';

    if (!text || !el.matches(':focus-visible')) {
      return;
    }

    this.showTooltip(el, text);
    this.isVisible_ = true;
  }

  private toggleForTouch_(el: HTMLElement): void {
    const wasShownHere = this.isVisible_ && this.shownFor_ === el;

    this.dismiss_();

    if (wasShownHere) {
      return;
    }

    const text = el.getAttribute(this.tooltipTag) ?? '';

    if (text) {
      this.showTooltip(el, text);
      this.isVisible_ = true;
      this.shownFor_ = el;
    }
  }

  private onClick_(el: HTMLElement, state: TooltipHandlerState, e: MouseEvent): void {
    // A label forwards its tap to its input as a second click; that echo must not toggle the tooltip again (#488)
    if (e.target !== el && (e.target as HTMLElement | null)?.tagName === 'INPUT' && el.tagName === 'LABEL') {
      return;
    }

    if (state.handledByTouch) {
      state.handledByTouch = false;

      return;
    }

    if (el.hasAttribute(this.tapAttr)) {
      this.toggleForTouch_(el);

      return;
    }

    this.dismiss_();
  }

  /** Re-renders the visible tooltip when it belongs to `el` and the element's text changed while it was showing (#274). */
  refreshTooltip(el: HTMLElement): void {
    if (!this.isInstalled_) {
      return;
    }
    if (this.activeTarget_ !== el || !el.isConnected) {
      return;
    }
    const text = el.getAttribute(this.tooltipTag) ?? '';

    if (text) {
      this.showTooltip(el, text);
    } else {
      this.hideTooltip();
    }
  }

  /** True while the tooltip's element is still attached, rendered and under the pointer or keyboard focus. */
  private isTargetStillActive_(): boolean {
    const target = this.activeTarget_;

    if (!target || !target.isConnected) {
      return false;
    }
    const rect = target.getBoundingClientRect();

    if (rect.width === 0 && rect.height === 0) {
      return false;
    }
    if (target === this.shownFor_) {
      return true;
    }

    // #422: a mouse click focuses the control and some browsers keep matching :focus-visible, which kept the bubble
    // alive after the pointer left. Focus only counts while the last input was the keyboard.
    return target.matches(':hover') || (this.lastInputWasKeyboard_ && target.matches(':focus-visible'));
  }

  private startWatchdog_(): void {
    this.stopWatchdog_();
    this.watchTimer_ = setInterval(() => {
      if (!this.isTargetStillActive_()) {
        this.hideTooltip();
        this.isVisible_ = false;
        this.shownFor_ = null;
      }
    }, Tooltips.WATCH_INTERVAL_);
  }

  private stopWatchdog_(): void {
    if (this.watchTimer_) {
      clearInterval(this.watchTimer_);
      this.watchTimer_ = null;
    }
    this.attrObserver_?.disconnect();
    this.activeTarget_ = null;
  }

  /** Re-renders the visible tooltip whenever its target's kt-tooltip attribute changes (#354). */
  private observeTarget_(targetEl: HTMLElement): void {
    if (typeof MutationObserver === 'undefined') {
      return;
    }
    this.attrObserver_ ??= new MutationObserver(() => {
      const target = this.activeTarget_;

      if (target) {
        this.refreshTooltip(target);
      }
    });
    this.attrObserver_.observe(targetEl, { attributes: true, attributeFilter: [this.tooltipTag] });
  }

  hideTooltip() {
    this.stopWatchdog_();
    const tooltipDiv = document.getElementById('tooltip');

    if (tooltipDiv) {
      tooltipDiv.classList.remove('kt-tooltip-visible');
    }
  }

  /** Returns the popup div, creating it when missing (phone boots can skip or miss uiManagerInit). */
  private ensureTooltipDiv_(): HTMLElement {
    const existing = document.getElementById('tooltip');

    if (existing) {
      return existing;
    }

    const tooltipDiv = document.createElement('div');

    tooltipDiv.id = 'tooltip';
    tooltipDiv.className = 'kt-tooltip-popup';
    document.body.appendChild(tooltipDiv);

    return tooltipDiv;
  }

  showTooltip(targetEl: HTMLElement, text: string): void {
    if (!this.isInstalled_) {
      return;
    }
    const tooltipDiv = this.ensureTooltipDiv_();

    if (!tooltipDiv) {
      return;
    }

    // Set tooltip content
    tooltipDiv.replaceChildren(sanitizeTooltipHtml(text));

    // Make the tooltip measurable, then read both rects back-to-back. The target's
    // bounds are independent of the measuring class, so reading them before removing
    // the class keeps the second read on the same clean layout instead of forcing a
    // second reflow (batched read → single forced layout).
    tooltipDiv.classList.add('kt-tooltip-measuring');
    const tooltipRect = tooltipDiv.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();

    tooltipDiv.classList.remove('kt-tooltip-measuring');

    const ctx: TooltipPlacementContext = { targetEl, tooltipRect, targetRect, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
    const pos = Tooltips.defaultPosition_(ctx);

    if (!Tooltips.placeBesideDrawer_(ctx, pos)) {
      return;
    }
    Tooltips.placeBesideInfoBox_(ctx, pos);
    Tooltips.placeBesideProbabilityMenu_(ctx, pos);
    Tooltips.placeBesideCustomMenu_(ctx, pos);
    Tooltips.keepOverPassLane_(ctx, pos);

    tooltipDiv.style.left = `${pos.left}px`;
    tooltipDiv.style.top = `${pos.top}px`;
    tooltipDiv.classList.add('kt-tooltip-visible');
    // startWatchdog_ clears activeTarget_ (via stopWatchdog_), so assign it afterwards or the watchdog hides the
    // bubble at its first tick (#277) and refreshTooltip never matches (#274).
    this.startWatchdog_();
    this.activeTarget_ = targetEl;
    this.observeTarget_(targetEl);
  }

  /** Above the element and centered, flipped below when there is no room above, then clamped to the viewport. */
  private static defaultPosition_(ctx: TooltipPlacementContext): TooltipPosition {
    const { tooltipRect, targetRect, viewportWidth, viewportHeight } = ctx;

    // Default: position above the element, centered horizontally
    let top = targetRect.top + window.scrollY - tooltipRect.height - 8;
    let left = targetRect.left + window.scrollX + targetRect.width / 2 - tooltipRect.width / 2;

    // If not enough space above, position below
    if (targetRect.top < tooltipRect.height + 16) {
      top = targetRect.bottom + window.scrollY + 8;
    }

    // Clamp horizontally to viewport
    left = Math.max(8, Math.min(left, viewportWidth - tooltipRect.width - 8));

    // Clamp vertically to viewport
    top = Math.max(8, Math.min(top, viewportHeight + window.scrollY - tooltipRect.height - 8));

    return { left, top };
  }

  /** Returns false when the tooltip must not be shown at all (no room beside the drawer). */
  private static placeBesideDrawer_(ctx: TooltipPlacementContext, pos: TooltipPosition): boolean {
    const { targetEl, tooltipRect, targetRect, viewportWidth, viewportHeight } = ctx;

    // Left drawer rows: open beside the drawer so the popup never covers a neighbouring row's label or shortcut (#298).
    const drawerEl = targetEl.closest<HTMLElement>('.plugin-drawer');

    if (drawerEl) {
      const drawerRect = drawerEl.getBoundingClientRect();
      const sideLeft = drawerRect.right + 8;

      if (sideLeft + tooltipRect.width + 8 > viewportWidth) {
        // No room beside the drawer (phone): the row label is already on screen, so show nothing.
        return false;
      }
      pos.left = sideLeft;
      // Never rise above the drawer's top edge: the strip over it (Access Timeline chip, nav bar) is not part of the drawer (#434)
      const minTop = Math.max(8, drawerRect.top + window.scrollY + 4);

      pos.top = Math.max(
        minTop,
        Math.min(targetRect.top + window.scrollY + targetRect.height / 2 - tooltipRect.height / 2, viewportHeight + window.scrollY - tooltipRect.height - 8)
      );
    }

    return true;
  }

  private static placeBesideInfoBox_(ctx: TooltipPlacementContext, pos: TooltipPosition): void {
    const { targetEl, tooltipRect, targetRect, viewportWidth, viewportHeight } = ctx;

    // Info box rows: open beside the box (left, else right) so the popup never hides the neighbouring values (#273)
    const infoBoxEl = targetEl.closest<HTMLElement>('#sat-infobox');

    if (infoBoxEl) {
      const boxRect = infoBoxEl.getBoundingClientRect();
      const sideTop = Math.max(
        8,
        Math.min(targetRect.top + window.scrollY + targetRect.height / 2 - tooltipRect.height / 2, viewportHeight + window.scrollY - tooltipRect.height - 8)
      );

      if (boxRect.left - 8 - tooltipRect.width >= 8) {
        pos.left = boxRect.left - 8 - tooltipRect.width;
        pos.top = sideTop;
      } else if (boxRect.right + 8 + tooltipRect.width + 8 <= viewportWidth) {
        pos.left = boxRect.right + 8;
        pos.top = sideTop;
      }
    }
  }

  private static placeBesideProbabilityMenu_(ctx: TooltipPlacementContext, pos: TooltipPosition): void {
    const { targetEl, tooltipRect, targetRect, viewportWidth, viewportHeight } = ctx;

    // Collisions probability badge: open beside the side menu so the long probability text never covers the Export
    // buttons or the neighbouring cards (#356)
    const probMenuEl = targetEl.matches('.cp-prob') ? targetEl.closest<HTMLElement>('.side-menu-parent') : null;

    if (probMenuEl) {
      const menuRight = probMenuEl.getBoundingClientRect().right;

      // The floating bottom-center pill occupies the lowest ~68px of the viewport: keep the bubble above that band (#420)
      const pillBand = 68;
      const maxTop = viewportHeight + window.scrollY - pillBand - tooltipRect.height - 8;

      if (menuRight + 8 + tooltipRect.width + 8 <= viewportWidth) {
        pos.left = menuRight + 8;
        pos.top = Math.max(8, Math.min(targetRect.top + window.scrollY + targetRect.height / 2 - tooltipRect.height / 2, maxTop));
      } else {
        pos.top = Math.max(8, Math.min(pos.top, maxTop));
      }
    }
  }

  private static placeBesideCustomMenu_(ctx: TooltipPlacementContext, pos: TooltipPosition): void {
    const { targetEl, tooltipRect, targetRect, viewportWidth, viewportHeight } = ctx;

    // Custom Sensor form fields: open beside the side menu so the bubble never covers the field's own label or the row
    // above it (#495, #496) and Settings rows (#488)
    const customSensorEl = targetEl.closest<HTMLElement>('#custom-sensor-menu-form, #settings-menu');
    const customMenuEl = customSensorEl?.closest<HTMLElement>('.side-menu-parent') ?? null;

    if (customMenuEl) {
      const menuRect = customMenuEl.getBoundingClientRect();

      // Settings on a phone has no room beside the menu; below the row would cover the next row's control, so keep the
      // default position above it (#663)
      if (customSensorEl?.id === 'settings-menu' && menuRect.right + tooltipRect.width + 16 > viewportWidth) {
        return;
      }

      const placed = computeSideTooltipPlacement({
        menu: menuRect,
        target: targetRect,
        tip: tooltipRect,
        viewport: { width: viewportWidth, height: viewportHeight },
        scrollY: window.scrollY,
      });

      pos.left = placed.left;
      pos.top = placed.top;
    }
  }

  private static keepOverPassLane_(ctx: TooltipPlacementContext, pos: TooltipPosition): void {
    const { targetEl } = ctx;

    // Access Timeline pass bars: keep the bubble over the lane so a long bar's centred tooltip never covers the row's sensor name (#431)
    const passLaneEl = targetEl.matches('.access-timeline__pass') ? targetEl.closest<HTMLElement>('.access-timeline__lane') : null;

    if (passLaneEl) {
      pos.left = Math.max(pos.left, passLaneEl.getBoundingClientRect().left + 4);
    }
  }
}
