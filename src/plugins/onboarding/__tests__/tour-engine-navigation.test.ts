import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { TourEngine, type TourStep } from '@app/plugins/onboarding/tour-engine';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TEXTS = {
  next: 'Next',
  back: 'Back',
  skip: 'Skip',
  skipConfirm: 'Sure?',
  skipYes: 'Yes',
  skipNo: 'No',
  stepLabel: '{current} of {total}',
  stepDone: 'Done. Take a look.',
};

const coachmark = (id: string, overrides: Partial<TourStep> = {}): TourStep => ({
  id,
  kind: 'coachmark',
  title: `title-${id}`,
  body: `body-${id}`,
  target: () => document.getElementById('tour-target'),
  ...overrides,
});

const click = (action: string): void => {
  (document.querySelector(`[data-tour-action="${action}"]`) as HTMLElement).click();
};

describe('TourEngine navigation, skip confirmation and key handling', () => {
  let onFinish: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '<div id="tour-target"></div>';
    onFinish = vi.fn();
  });

  afterEach(() => {
    document.getElementById('kt-tour-root')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('back', () => {
    it('does nothing on the first step or when the tour is not running', () => {
      const engine = new TourEngine({ steps: [coachmark('one'), coachmark('two')], texts: TEXTS, onFinish });

      engine.back();
      expect(engine.currentStep).toBeNull();
      engine.start();
      engine.back();
      expect(engine.currentStep?.id).toBe('one');
      engine.stop();
    });

    it('returns to the previous step via the method, the Back button and ArrowLeft', () => {
      const engine = new TourEngine({ steps: [coachmark('one'), coachmark('two'), coachmark('three')], texts: TEXTS, onFinish });

      engine.start();
      engine.next();
      engine.next();
      expect(engine.currentStep?.id).toBe('three');
      engine.back();
      expect(engine.currentStep?.id).toBe('two');
      click('back');
      expect(engine.currentStep?.id).toBe('one');
      engine.next();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      expect(engine.currentStep?.id).toBe('one');
      expect(onFinish).not.toHaveBeenCalled();
      engine.stop();
    });

    it('runs the left step exit hook when going back', () => {
      const afterExit = vi.fn();
      const engine = new TourEngine({ steps: [coachmark('one'), coachmark('two', { afterExit })], texts: TEXTS, onFinish });

      engine.start();
      engine.next();
      engine.back();
      expect(afterExit).toHaveBeenCalledTimes(1);
      engine.stop();
    });
  });

  describe('skip confirmation', () => {
    const confirmEl = () => document.querySelector('.kt-tour-confirm-skip') as HTMLElement;

    it('shows the confirmation on Skip and hides it on cancel', () => {
      const engine = new TourEngine({ steps: [coachmark('one')], texts: TEXTS, onFinish });

      engine.start();
      expect(confirmEl().classList.contains('start-hidden')).toBe(true);
      click('skip');
      expect(confirmEl().classList.contains('start-hidden')).toBe(false);
      click('cancel-skip');
      expect(confirmEl().classList.contains('start-hidden')).toBe(true);
      expect(onFinish).not.toHaveBeenCalled();
      engine.stop();
    });

    it('confirming ends the tour as skipped', () => {
      const engine = new TourEngine({ steps: [coachmark('one')], texts: TEXTS, onFinish });

      engine.start();
      click('skip');
      click('confirm-skip');
      expect(onFinish).toHaveBeenCalledWith('skipped', 'one');
    });

    it('Escape asks first, then a second Escape skips', () => {
      const engine = new TourEngine({ steps: [coachmark('one')], texts: TEXTS, onFinish });

      engine.start();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(confirmEl().classList.contains('start-hidden')).toBe(false);
      expect(onFinish).not.toHaveBeenCalled();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(onFinish).toHaveBeenCalledWith('skipped', 'one');
    });
  });

  describe('keyup containment', () => {
    const run = (step: TourStep, from: () => EventTarget): boolean => {
      const engine = new TourEngine({ steps: [step], texts: TEXTS, onFinish });
      const reached = vi.fn();

      engine.start();
      window.addEventListener('keyup', reached);
      from().dispatchEvent(new KeyboardEvent('keyup', { key: 'x', bubbles: true }));
      window.removeEventListener('keyup', reached);
      engine.stop();

      return reached.mock.calls.length > 0;
    };

    it('lets keys through on a coachmark with a target', () => {
      expect(run(coachmark('one'), () => document.body)).toBe(true);
    });

    it('swallows keys on card steps', () => {
      expect(run({ id: 'card', kind: 'card', title: 'c', body: 'b' }, () => document.body)).toBe(false);
    });

    it('swallows keys on a coachmark without a target', () => {
      expect(run(coachmark('one', { target: undefined }), () => document.body)).toBe(false);
    });

    it('swallows keys typed inside the popover of a targeted coachmark', () => {
      expect(run(coachmark('one'), () => document.querySelector('.kt-tour-popover') as HTMLElement)).toBe(false);
    });

    it('yields to foreground help', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="help-outer-container" style="display:block"></div>');
      expect(run({ id: 'card', kind: 'card', title: 'c', body: 'b' }, () => document.body)).toBe(true);
    });
  });

  describe('dwell edge cases', () => {
    it('still dwells and advances when the dots container is gone', () => {
      vi.useFakeTimers();
      const engine = new TourEngine({
        steps: [coachmark('one', { advanceOn: { event: EventBusEvent.propRateChanged, dwellMs: 1_000 } }), coachmark('two')],
        texts: TEXTS,
        onFinish,
      });

      engine.start();
      document.querySelector('.kt-tour-dots')?.remove();
      EventBus.getInstance().emit(EventBusEvent.propRateChanged, 2);
      vi.advanceTimersByTime(400);
      expect(document.getElementById('kt-tour-root')?.classList.contains('kt-tour-dwell')).toBe(true);
      expect(document.querySelector('.kt-tour-done-note')).toBeNull();
      vi.advanceTimersByTime(1_100);
      expect(engine.currentStep?.id).toBe('two');
      engine.stop();
    });

    it('hides the Do it for me button while dwelling', () => {
      vi.useFakeTimers();
      const engine = new TourEngine({
        steps: [
          coachmark('one', {
            actionButton: { label: 'Do it', action: vi.fn() },
            advanceOn: { event: EventBusEvent.propRateChanged, dwellMs: 1_000 },
          }),
          coachmark('two'),
        ],
        texts: TEXTS,
        onFinish,
      });

      engine.start();
      EventBus.getInstance().emit(EventBusEvent.propRateChanged, 2);
      vi.advanceTimersByTime(400);
      expect(document.querySelector('[data-tour-action="do-it"]')?.classList.contains('start-hidden')).toBe(true);
      engine.stop();
    });

    it('does not advance when the tour was stopped during the dwell', () => {
      vi.useFakeTimers();
      const engine = new TourEngine({
        steps: [coachmark('one', { advanceOn: { event: EventBusEvent.propRateChanged, dwellMs: 1_000 } }), coachmark('two')],
        texts: TEXTS,
        onFinish,
      });

      engine.start();
      EventBus.getInstance().emit(EventBusEvent.propRateChanged, 2);
      vi.advanceTimersByTime(400);
      Object.defineProperty(engine, 'currentStep', { get: () => null });
      vi.advanceTimersByTime(1_100);
      expect(onFinish).not.toHaveBeenCalled();
      expect(document.getElementById('kt-tour-root')).not.toBeNull();
      engine.stop();
    });
  });
});
