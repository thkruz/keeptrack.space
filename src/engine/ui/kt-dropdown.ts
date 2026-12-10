/**
 * Popup list for a trigger element: placement, open/close animation, outside-click close and callbacks.
 *
 * Replaces Materialize's Dropdown for the styled select (material-select.ts). Behaviour follows the library's
 * (same placement maths, same scale/opacity animation, same timings) with the options the select used fixed:
 * the list is not placed over the trigger, a click inside it does not close it, focus moves into the list on open
 * and back to the trigger on close. Arrow, Enter, Escape and type-ahead keys are handled by the owner's
 * `onListKeydown`, which is attached to the list while it is open.
 */
export interface KtDropdownOptions {
  /** Element the list is appended to instead of sitting after the trigger. */
  container?: HTMLElement;
  inDuration?: number;
  outDuration?: number;
  onOpenStart?: () => void;
  onOpenEnd?: () => void;
  onCloseStart?: () => void;
  onCloseEnd?: () => void;
  /** Keydown handler attached to the list while it is open. */
  onListKeydown?: (e: KeyboardEvent) => void;
}

interface Alignments {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
  spaceOnTop: number;
  spaceOnRight: number;
  spaceOnBottom: number;
  spaceOnLeft: number;
}

export class KtDropdown {
  isOpen = false;
  /** True when the list is cut off by the viewport and has to scroll. */
  isScrollable = false;

  private readonly listEl_: HTMLElement;
  private readonly options_: Required<Pick<KtDropdownOptions, 'inDuration' | 'outDuration'>> & KtDropdownOptions;
  private isDestroyed_ = false;

  constructor(
    private readonly el_: HTMLElement,
    options: KtDropdownOptions = {}
  ) {
    this.options_ = { inDuration: 150, outDuration: 250, ...options };
    const id = el_.dataset.target;

    this.listEl_ = document.getElementById(id ?? '') as HTMLElement;
    this.el_.ariaExpanded = 'false';

    if (this.options_.container) {
      this.options_.container.append(this.listEl_);
    } else {
      this.el_.after(this.listEl_);
    }
    // popover="" keeps the list out of the page's stacking; tabindex lets it take focus for keyboard navigation.
    this.listEl_.popover = '';
    this.listEl_.tabIndex = 0;
    for (const child of Array.from(this.listEl_.children)) {
      if (!child.getAttribute('tabindex')) {
        child.setAttribute('tabindex', '0');
      }
    }

    this.el_.addEventListener('keydown', this.onTriggerKeydown_);
    this.el_.addEventListener('click', this.onTriggerClick_);
  }

  open = (): void => {
    if (this.isOpen || this.isDestroyed_) {
      return;
    }
    this.isOpen = true;
    this.options_.onOpenStart?.();
    this.resetStyles_();
    this.listEl_.style.display = 'block';
    this.place_();
    this.animateIn_();
    // One tick later so the click that opened the list is not also seen as an outside click.
    setTimeout(() => this.addOpenHandlers_(), 0);
    this.el_.ariaExpanded = 'true';
  };

  close = (): void => {
    if (!this.isOpen) {
      return;
    }
    this.isOpen = false;
    this.options_.onCloseStart?.();
    this.animateOut_();
    this.removeOpenHandlers_();
    this.el_.focus();
    this.el_.ariaExpanded = 'false';
  };

  /** Re-place an open list after its contents changed size. */
  recalculateDimensions = (): void => {
    if (this.isOpen) {
      this.resetPositionStyles_();
      this.place_();
    }
  };

  /** Detach the owner's handlers from an open list (a control destroyed while open never reaches its close). */
  removeOpenHandlers(): void {
    this.removeOpenHandlers_();
  }

  destroy(): void {
    this.isDestroyed_ = true;
    this.resetStyles_();
    this.el_.removeEventListener('keydown', this.onTriggerKeydown_);
    this.el_.removeEventListener('click', this.onTriggerClick_);
  }

  private addOpenHandlers_(): void {
    if (!this.isOpen) {
      return;
    }
    document.body.addEventListener('click', this.onDocumentClick_);
    if (this.options_.onListKeydown) {
      this.listEl_.addEventListener('keydown', this.options_.onListKeydown);
    }
    window.addEventListener('resize', this.onWindowResize_);
  }

  private removeOpenHandlers_(): void {
    document.body.removeEventListener('click', this.onDocumentClick_);
    if (this.options_.onListKeydown) {
      this.listEl_.removeEventListener('keydown', this.options_.onListKeydown);
    }
    window.removeEventListener('resize', this.onWindowResize_);
  }

  private readonly onTriggerClick_ = (e: Event): void => {
    e.preventDefault();
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  };

  private readonly onTriggerKeydown_ = (e: KeyboardEvent): void => {
    if ((e.key === 'ArrowDown' || e.key === 'Enter') && !this.isOpen) {
      e.preventDefault();
      this.open();
    }
  };

  private readonly onDocumentClick_ = (e: Event): void => {
    if (!(e.target as Element | null)?.closest?.('.dropdown-content')) {
      // One tick later, so a click that also reaches the trigger (a select's label) does not close then reopen.
      setTimeout(() => {
        if (this.isOpen) {
          this.close();
        }
      }, 0);
    }
  };

  private readonly onWindowResize_ = (): void => {
    // Only re-place a list that is still visible (a media query may have hidden the trigger).
    if (this.el_.offsetParent) {
      this.recalculateDimensions();
    }
  };

  private resetStyles_(): void {
    this.listEl_.style.display = '';
    this.resetPositionStyles_();
    this.listEl_.style.transform = '';
    this.listEl_.style.opacity = '';
  }

  private resetPositionStyles_(): void {
    const s = this.listEl_.style;

    s.width = '';
    s.height = '';
    s.left = '';
    s.top = '';
    s.transformOrigin = '';
  }

  private animateIn_(): void {
    const duration = this.options_.inDuration;
    const s = this.listEl_.style;

    s.transition = 'none';
    s.opacity = '0';
    s.transform = 'scale(0.3, 0.3)';
    setTimeout(() => {
      s.transition = `opacity ${duration}ms ease, transform ${duration}ms ease`;
      s.opacity = '1';
      s.transform = 'scale(1, 1)';
    }, 1);
    setTimeout(() => {
      this.listEl_.focus();
      this.options_.onOpenEnd?.();
    }, duration);
  }

  private animateOut_(): void {
    const duration = this.options_.outDuration;
    const s = this.listEl_.style;

    s.transition = `opacity ${duration}ms ease, transform ${duration}ms ease`;
    s.opacity = '0';
    s.transform = 'scale(0.3, 0.3)';
    setTimeout(() => {
      this.resetStyles_();
      this.options_.onCloseEnd?.();
    }, duration);
  }

  private closestOverflowAncestor_(): HTMLElement {
    let ancestor = this.listEl_.parentElement;

    while (ancestor && ancestor !== document.documentElement) {
      if (!['HTML', 'BODY'].includes(ancestor.tagName) && getComputedStyle(ancestor).overflow !== 'visible') {
        return ancestor;
      }
      ancestor = ancestor.parentElement;
    }

    return (this.listEl_.offsetParent ?? this.listEl_.parentNode) as HTMLElement;
  }

  private place_(): void {
    const container = this.closestOverflowAncestor_();

    if (getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    // Width first: the trigger's width, so the measurements below are taken at the final width.
    this.listEl_.style.width = `${this.el_.getBoundingClientRect().width}px`;
    const pos = this.position_(container);
    const s = this.listEl_.style;

    s.left = `${pos.x}px`;
    s.top = `${pos.y}px`;
    s.height = `${pos.height}px`;
    s.width = `${pos.width}px`;
    s.transformOrigin = `${pos.horizontal === 'left' ? '0' : '100%'} ${pos.vertical === 'top' ? '0' : '100%'}`;
  }

  private alignments_(container: HTMLElement, bounds: { left: number; top: number; height: number; width: number }, offset: number): Alignments {
    const can: Alignments = { top: true, right: true, bottom: true, left: true, spaceOnTop: 0, spaceOnRight: 0, spaceOnBottom: 0, spaceOnLeft: 0 };
    const allowsOverflow = getComputedStyle(container).overflow === 'visible';
    const containerRect = container.getBoundingClientRect();
    const containerHeight = Math.min(containerRect.height, window.innerHeight);
    const containerWidth = Math.min(containerRect.width, window.innerWidth);
    const triggerRect = this.el_.getBoundingClientRect();
    const scrolledX = bounds.left - container.scrollLeft;
    const scrolledTop = bounds.top - container.scrollTop;
    const scrolledBottom = bounds.top + triggerRect.height - container.scrollTop;

    can.spaceOnRight = allowsOverflow ? window.innerWidth - (triggerRect.left + bounds.width) : containerWidth - (scrolledX + bounds.width);
    can.left = can.spaceOnRight >= 0;
    can.spaceOnLeft = allowsOverflow ? triggerRect.right - bounds.width : scrolledX - bounds.width + triggerRect.width;
    can.right = can.spaceOnLeft >= 0;
    can.spaceOnBottom = allowsOverflow ? window.innerHeight - (triggerRect.top + bounds.height + offset) : containerHeight - (scrolledTop + bounds.height + offset);
    can.top = can.spaceOnBottom >= 0;
    can.spaceOnTop = allowsOverflow ? triggerRect.bottom - (bounds.height + offset) : scrolledBottom - (bounds.height - offset);
    can.bottom = can.spaceOnTop >= 0;

    return can;
  }

  private position_(container: HTMLElement): { x: number; y: number; vertical: 'top' | 'bottom'; horizontal: 'left' | 'right'; height: number; width: number } {
    const trigger = this.el_.getBoundingClientRect();
    const list = this.listEl_.getBoundingClientRect();
    let height = list.height;
    let width = list.width;
    let x = trigger.left - list.left;
    let y = trigger.top - list.top;
    const align = this.alignments_(container, { left: x, top: y, height, width }, trigger.height);
    let vertical: 'top' | 'bottom' = 'top';
    let horizontal: 'left' | 'right' = 'left';

    y += trigger.height;
    this.isScrollable = false;
    if (!align.top) {
      if (align.bottom) {
        vertical = 'bottom';
        y -= trigger.height;
      } else {
        this.isScrollable = true;
        // Cut the list off at the side with more room, leaving 20 px of padding.
        height -= 20;
        if (align.spaceOnTop > align.spaceOnBottom) {
          vertical = 'bottom';
          height += align.spaceOnTop;
          y -= align.spaceOnTop - 20 + trigger.height;
        } else {
          height += align.spaceOnBottom;
        }
      }
    }
    if (!align.left) {
      if (align.right) {
        horizontal = 'right';
      } else if (align.spaceOnLeft > align.spaceOnRight) {
        horizontal = 'right';
        width += align.spaceOnLeft;
        x -= align.spaceOnLeft;
      } else {
        width += align.spaceOnRight;
      }
    }
    if (vertical === 'bottom') {
      y -= list.height;
    }
    if (horizontal === 'right') {
      x += trigger.width - list.width;
    }

    return { x, y, vertical, horizontal, height, width };
  }
}
