import { TourEngine, type TourStep } from '@app/plugins/onboarding/tour-engine';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const TEXTS = {
  next: 'Next',
  back: 'Back',
  skip: 'Skip',
  skipConfirm: 'Sure?',
  skipYes: 'Yes',
  skipNo: 'No',
  stepLabel: '{current} of {total}',
  stepDone: 'Done.',
};

const step = (id: string): TourStep => ({
  id,
  kind: 'coachmark',
  title: id,
  body: id,
  target: () => document.getElementById('tour-target'),
});

const isActive = () => document.body.classList.contains(TourEngine.ACTIVE_CLASS);

/** The class replaces body:has(#kt-tour-root) in the sponsor banner CSS, so it must track the root element exactly. */
describe('TourEngine body class', () => {
  let onFinish: ReturnType<typeof vi.fn>;

  const make = (count = 2) => new TourEngine({ steps: Array.from({ length: count }, (_, i) => step(`s${i}`)), texts: TEXTS, onFinish });

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.className = '';
    document.body.innerHTML = '<div id="tour-target"></div>';
    onFinish = vi.fn();
  });

  afterEach(() => {
    document.getElementById('kt-tour-root')?.remove();
    document.body.className = '';
    vi.restoreAllMocks();
  });

  it('is set when the tour root is inserted', () => {
    const engine = make();

    expect(isActive()).toBe(false);
    engine.start();
    expect(document.getElementById('kt-tour-root')).not.toBeNull();
    expect(isActive()).toBe(true);
    engine.stop();
  });

  it('is cleared when the last step completes', () => {
    const engine = make(1);

    engine.start();
    engine.next();
    expect(onFinish).toHaveBeenCalledWith('completed', 's0');
    expect(document.getElementById('kt-tour-root')).toBeNull();
    expect(isActive()).toBe(false);
  });

  it('is cleared when the tour is skipped', () => {
    const engine = make();

    engine.start();
    engine.skipTour();
    expect(onFinish).toHaveBeenCalledWith('skipped', 's0');
    expect(isActive()).toBe(false);
  });

  it('is cleared by stop() without firing onFinish', () => {
    const engine = make();

    engine.start();
    engine.stop();
    expect(onFinish).not.toHaveBeenCalled();
    expect(isActive()).toBe(false);
  });

  it('stays set across a restart and is cleared afterwards', () => {
    const engine = make();

    engine.start();
    engine.start();
    expect(document.querySelectorAll('#kt-tour-root')).toHaveLength(1);
    expect(isActive()).toBe(true);
    engine.finish('skipped');
    expect(isActive()).toBe(false);
  });
});
