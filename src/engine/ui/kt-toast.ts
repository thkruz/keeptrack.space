/**
 * A toast card in the shared `#toast-container`. Replaces Materialize's Toast: the same `.toast` element in a
 * fixed container, cloned from a `<template>`, dismissed by `dismiss()` or a horizontal swipe.
 *
 * Auto-dismiss timing belongs to the caller (it reads `timeRemaining` and calls `dismiss()`), so this class has
 * no timer of its own. `dismiss()` is idempotent: a second call, from a swipe racing a timer for instance,
 * does nothing.
 */
export class KtToast {
  static readonly CONTAINER_ID = 'toast-container';
  /** Matches the 375 ms `.kt-toast-dismissing` transition in materialize-local.css. */
  private static readonly EXIT_MS_ = 375;
  private static readonly SWIPE_DISMISS_PX_ = 80;

  readonly el: HTMLElement;
  /** Milliseconds the caller keeps the toast up before dismissing it. */
  timeRemaining = 0;
  private isDismissed_ = false;

  constructor(options: { templateId: string }) {
    const template = document.getElementById(options.templateId) as HTMLTemplateElement | null;
    const source = template?.content.firstElementChild;
    const el = (source ? source.cloneNode(true) : document.createElement('div')) as HTMLElement;

    el.classList.add('toast');
    el.setAttribute('role', 'status');
    this.el = el;
    KtToast.container_().appendChild(el);
    this.bindSwipe_();
  }

  /** Remove every toast that is still showing. */
  static dismissAll(): void {
    document
      .getElementById(KtToast.CONTAINER_ID)
      ?.querySelectorAll<HTMLElement>('.toast')
      .forEach((toast) => toast.remove());
    document.getElementById(KtToast.CONTAINER_ID)?.remove();
  }

  dismiss(): void {
    if (this.isDismissed_) {
      return;
    }
    this.isDismissed_ = true;
    this.el.classList.add('kt-toast-dismissing');
    setTimeout(() => {
      this.el.remove();
      const container = document.getElementById(KtToast.CONTAINER_ID);

      if (container && container.childElementCount === 0) {
        container.remove();
      }
    }, KtToast.EXIT_MS_);
  }

  private static container_(): HTMLElement {
    let container = document.getElementById(KtToast.CONTAINER_ID);

    if (!container) {
      container = document.createElement('div');
      container.id = KtToast.CONTAINER_ID;
      document.body.appendChild(container);
    }

    return container;
  }

  /** Drag a toast sideways past the threshold to dismiss it; a shorter drag springs back. */
  private bindSwipe_(): void {
    let startX = 0;
    let dragging = false;
    let moved = false;

    this.el.addEventListener('pointerdown', (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('button')) {
        return;
      }
      dragging = true;
      moved = false;
      startX = e.clientX;
    });
    this.el.addEventListener('pointermove', (e: PointerEvent) => {
      if (!dragging) {
        return;
      }
      const dx = e.clientX - startX;

      if (Math.abs(dx) > 5) {
        moved = true;
      }
      this.el.style.transform = `translateX(${dx}px)`;
      this.el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / (KtToast.SWIPE_DISMISS_PX_ * 3)));
    });
    const end = (e: PointerEvent) => {
      if (!dragging) {
        return;
      }
      dragging = false;
      if (Math.abs(e.clientX - startX) > KtToast.SWIPE_DISMISS_PX_) {
        this.dismiss();
      } else {
        this.el.style.transform = '';
        this.el.style.opacity = '';
      }
    };

    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
    // A drag that moved must not also count as a click-to-dismiss on release.
    this.el.addEventListener(
      'click',
      (e) => {
        if (moved) {
          moved = false;
          e.stopImmediatePropagation();
        }
      },
      true
    );
  }
}
