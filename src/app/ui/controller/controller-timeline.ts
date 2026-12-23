import { ServiceLocator } from '@app/engine/core/service-locator';
import { userActionGate } from '@app/engine/core/user-action-gate';

// The Pro timeline owns pass calculation and activation. Navigate its rendered
// rows so the OSS build needs no Pro imports and clicks retain the normal gates.
export class ControllerTimeline {
  private row_ = 0;
  private column_ = 0;
  private expanded_ = false;
  private observer_?: MutationObserver;
  private target_?: HTMLElement;

  get available(): boolean {
    return Boolean(document.getElementById('access-timeline-main')?.getClientRects().length);
  }

  open(hint: HTMLElement): void {
    const timeline = document.getElementById('access-timeline');

    if (!timeline) {
      return;
    }
    this.row_ = 0;
    this.column_ = 0;
    this.expanded_ = !timeline.classList.contains('access-timeline--expanded');
    if (this.expanded_) {
      document.getElementById('access-timeline-expand-btn')?.click();
    }
    // Passes arrive asynchronously and rows can be replaced on time changes.
    this.observer_ = new MutationObserver(() => this.update(hint));
    this.observer_.observe(timeline, { childList: true, subtree: true });
    this.update(hint);
  }

  close(): void {
    this.observer_?.disconnect();
    this.target_?.classList.remove('gp-timeline-focus');
    this.target_ = undefined;
    if (this.expanded_ && document.querySelector('#access-timeline.access-timeline--expanded')) {
      document.getElementById('access-timeline-expand-btn')?.click();
    }
    this.expanded_ = false;
  }

  update(hint: HTMLElement, key = -1): void {
    if (key === 2) {
      document.querySelector<HTMLElement>('#access-timeline .access-timeline__mode-btn:not(.access-timeline__mode-btn--active)')?.click();
      this.row_ = 0;
      this.column_ = 0;
    } else if (key === 4 || key === 5) {
      const axis = document.getElementById('access-timeline-axis')?.getBoundingClientRect();

      if (axis) {
        document.getElementById('access-timeline-main')?.dispatchEvent(
          new WheelEvent('wheel', {
            clientX: axis.left + axis.width / 2,
            deltaY: key === 4 ? 100 : -100,
            cancelable: true,
          })
        );
      }
    }
    const rows = document.querySelectorAll<HTMLElement>('#access-timeline-rows .access-timeline__row');

    if (key === 12 || key === 13) {
      this.row_ += key === 12 ? -1 : 1;
      this.column_ = 0;
    }
    this.row_ = Math.max(0, Math.min(rows.length - 1, this.row_));
    const active = document.querySelector<HTMLElement>('#access-timeline .access-timeline__mode-btn--active');
    const prefix = active?.id === 'access-timeline-mode-sensors' ? 'sensor-' : 'sat-';
    // The mode button changes before the asynchronous pass calculation finishes.
    const pending = rows.length > 0 && !rows[this.row_].querySelector('[data-row-key]')?.getAttribute('data-row-key')?.startsWith(prefix);
    const row = pending ? undefined : rows[this.row_];
    const passes = row?.querySelectorAll<HTMLElement>('[data-pass-start]');
    const count = passes?.length ?? 0;

    if (key === 14 || key === 15) {
      this.column_ += key === 14 ? -1 : 1;
    }
    this.column_ = Math.max(0, Math.min(count, this.column_));
    const label = row?.querySelector<HTMLElement>('[data-row-key]');
    const target = this.column_ ? passes?.[this.column_ - 1] : label;
    const focus = target ?? active;

    if (focus !== this.target_) {
      this.target_?.classList.remove('gp-timeline-focus');
      this.target_ = focus;
      focus?.classList.add('gp-timeline-focus');
      focus?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const info = this.column_ ? target?.getAttribute('kt-tooltip') : label && `${label.textContent}  ·  ${count} passes`;
    const empty = pending ? 'Loading passes…' : document.getElementById('access-timeline-hint')?.textContent || 'No rows in this window';
    const controls = row ? `↑ ↓  Row    ← →  Pass    A  ${this.column_ ? 'Jump' : 'Select'}    ` : '';

    hint.textContent = `${active?.textContent?.trim()}  ·  ${info || empty}\n${controls}X  Mode    LB / RB  Zoom    LT / RT  Step time    B  Back`;
    if (key === 0) {
      const timeMs = Number(target?.dataset.passStart);

      if (!this.column_ || (Number.isFinite(timeMs) && ServiceLocator.getTimeManager().isTimeChangingEnabled && userActionGate.allowTime({ timeMs }))) {
        target?.click();
      }
    }
  }
}
