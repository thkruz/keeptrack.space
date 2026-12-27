import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { OnboardingPlugin } from '@app/plugins/onboarding/onboarding';
import { TourEngine, type TourStep } from '@app/plugins/onboarding/tour-engine';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface EngineOptions {
  onStepActionDone: (step: TourStep, isAssisted: boolean) => void;
  onStepShown: (step: TourStep, index: number, total: number) => void;
  onStepExit: (step: TourStep, reason: string) => void;
  onFinish: (reason: 'completed' | 'skipped', lastStepId: string | null) => void;
}

interface Internals {
  state_: {
    stage: string | null;
    stepId: string | null;
    status: string;
    persona: string | null;
    basicsDone: string[];
    tiers: { basics: string; power: string };
    powerChapters: Record<string, { status: string; stepId: string | null; completedAt?: number }>;
  };
  engine_: (TourEngine & { options_: EngineOptions }) | null;
  startBasics_(resumeStepId?: string): void;
  startWelcome_(): void;
  startChapter_(chapterId: string, isFirstRun: boolean): void;
  showBridge_(): void;
  openHub_(isFirstRun: boolean): void;
  showAccount_(): void;
  resume_(): void;
  wireChecklistMenu_(): void;
  track_(event: string, params?: Record<string, unknown>): void;
  finishTour_(isCelebrate: boolean): void;
}

const step = (id: string): TourStep => ({ id, kind: 'coachmark', title: id, body: id });

describe('OnboardingPlugin flow', () => {
  let plugin: OnboardingPlugin;
  let internal: Internals;
  /** Every engine a test starts: calling `onFinish` by hand drops the plugin's reference without stopping the engine. */
  let engines: TourEngine[];

  beforeEach(() => {
    engines = [];
    const start = TourEngine.prototype.start;

    vi.spyOn(TourEngine.prototype, 'start').mockImplementation(function (this: TourEngine, ...args) {
      engines.push(this);

      return start.apply(this, args);
    });
    localStorage.clear();
    PersistenceManager.resetInstance();
    setupStandardEnvironment();
    plugin = new OnboardingPlugin();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    internal = plugin as unknown as Internals;
  });

  afterEach(() => {
    for (const engine of engines) {
      engine.stop();
    }
    document.getElementById('kt-tour-root')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('resume_', () => {
    const stub = () => ({
      basics: vi.spyOn(internal, 'startBasics_').mockImplementation(() => undefined),
      bridge: vi.spyOn(internal, 'showBridge_').mockImplementation(() => undefined),
      hub: vi.spyOn(internal, 'openHub_').mockImplementation(() => undefined),
      account: vi.spyOn(internal, 'showAccount_').mockImplementation(() => undefined),
      welcome: vi.spyOn(internal, 'startWelcome_').mockImplementation(() => undefined),
    });

    it('resumes basics at the saved step', () => {
      const spies = stub();

      internal.state_.stage = 'basics';
      internal.state_.stepId = 'b4-select';
      internal.resume_();
      expect(spies.basics).toHaveBeenCalledWith('b4-select');
      expect(spies.welcome).not.toHaveBeenCalled();
    });

    it('resumes basics from the start when no step was saved', () => {
      const spies = stub();

      internal.state_.stage = 'basics';
      internal.state_.stepId = null;
      internal.resume_();
      expect(spies.basics).toHaveBeenCalledWith(undefined);
    });

    it('routes bridge, power and account stages to their screens', () => {
      const spies = stub();

      internal.state_.stage = 'bridge';
      internal.resume_();
      expect(spies.bridge).toHaveBeenCalledTimes(1);
      internal.state_.stage = 'power';
      internal.resume_();
      expect(spies.hub).toHaveBeenCalledWith(true);
      internal.state_.stage = 'account';
      internal.resume_();
      expect(spies.account).toHaveBeenCalledTimes(1);
      expect(spies.basics).not.toHaveBeenCalled();
    });

    it('falls back to the welcome card for the welcome stage and unknown stages', () => {
      const spies = stub();

      internal.state_.stage = 'welcome';
      internal.resume_();
      internal.state_.stage = null;
      internal.resume_();
      expect(spies.welcome).toHaveBeenCalledTimes(2);
    });
  });

  describe('startWelcome_', () => {
    it('does nothing while a tour is already running', () => {
      internal.startBasics_();
      const engine = internal.engine_;

      internal.state_.status = 'not-started';
      internal.startWelcome_();
      expect(internal.state_.status).toBe('not-started');
      expect(internal.engine_).toBe(engine);
    });

    it('records the welcome stage and tracks it as shown', () => {
      const track = vi.spyOn(internal, 'track_');

      internal.startWelcome_();
      expect(internal.state_.stage).toBe('welcome');
      expect(internal.state_.status).toBe('in-progress');
      expect(track).toHaveBeenCalledWith('onboarding_shown');
    });

    it('a persona chip toggles on and off and updates the drawer preset', () => {
      const setDefaultOpenGroups = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ pluginDrawer: { setDefaultOpenGroups } } as never);
      internal.startWelcome_();
      const chip = () => document.querySelector('[data-persona="operator"]') as HTMLElement;

      chip().click();
      expect(internal.state_.persona).toBe('operator');
      expect(chip().classList.contains('kt-tour-chip-selected')).toBe(true);
      expect(setDefaultOpenGroups).toHaveBeenCalledTimes(1);
      chip().click();
      expect(internal.state_.persona).toBeNull();
      expect(chip().classList.contains('kt-tour-chip-selected')).toBe(false);
      expect(setDefaultOpenGroups).toHaveBeenCalledTimes(2);
    });

    it('Start tour tracks the persona and begins the basics tour', () => {
      const track = vi.spyOn(internal, 'track_');
      const basics = vi.spyOn(internal, 'startBasics_').mockImplementation(() => undefined);

      internal.state_.persona = 'operator';
      internal.startWelcome_();
      (document.querySelector('[data-tour-button="start"]') as HTMLElement).click();
      expect(track).toHaveBeenCalledWith('onboarding_started', { persona: 'operator' });
      expect(basics).toHaveBeenCalledTimes(1);
    });

    it('Start tour reports no persona as none', () => {
      const track = vi.spyOn(internal, 'track_');

      vi.spyOn(internal, 'startBasics_').mockImplementation(() => undefined);
      internal.startWelcome_();
      (document.querySelector('[data-tour-button="start"]') as HTMLElement).click();
      expect(track).toHaveBeenCalledWith('onboarding_started', { persona: 'none' });
    });

    it('Explore on my own skips, tracks and shows the restart hint', () => {
      const track = vi.spyOn(internal, 'track_');

      internal.startWelcome_();
      (document.querySelector('[data-tour-button="explore"]') as HTMLElement).click();
      expect(internal.state_.status).toBe('skipped');
      expect(internal.state_.stage).toBeNull();
      expect(track).toHaveBeenCalledWith('onboarding_skipped', { tier: 'welcome', stepId: 'welcome' });
    });
  });

  describe('startBasics_ callbacks', () => {
    it('only a user-performed task counts as done, once', () => {
      internal.startBasics_();
      const opts = internal.engine_!.options_;

      opts.onStepActionDone(step('b1-globe'), true);
      expect(internal.state_.basicsDone).toEqual([]);
      opts.onStepActionDone(step('b1-globe'), false);
      opts.onStepActionDone(step('b1-globe'), false);
      expect(internal.state_.basicsDone).toEqual(['b1-globe']);
    });

    it('shown, exited and covered steps are tracked with the right mode', () => {
      internal.startBasics_();
      const opts = internal.engine_!.options_;
      const track = vi.spyOn(internal, 'track_');

      opts.onStepShown(step('b2-zoom'), 1, 7);
      expect(internal.state_.stepId).toBe('b2-zoom');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_viewed', { tier: 'basics', stepId: 'b2-zoom', index: 1, total: 7 });
      internal.state_.basicsDone = ['b1-globe'];
      opts.onStepExit(step('b1-globe'), 'action');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_completed', { tier: 'basics', stepId: 'b1-globe', mode: 'action' });
      opts.onStepExit(step('b4-select'), 'action');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_completed', { tier: 'basics', stepId: 'b4-select', mode: 'assisted' });
      opts.onStepExit(step('b2-zoom'), 'next');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_covered', { tier: 'basics', stepId: 'b2-zoom', mode: 'next' });
      track.mockClear();
      opts.onStepExit(step('b2-zoom'), 'back');
      expect(track).not.toHaveBeenCalled();
    });

    it('finishing the tour moves on to the bridge', () => {
      internal.startBasics_();
      const opts = internal.engine_!.options_;
      const bridge = vi.spyOn(internal, 'showBridge_').mockImplementation(() => undefined);

      opts.onFinish('completed', 'b7-drawer');
      expect(internal.engine_).toBeNull();
      expect(internal.state_.tiers.basics).toBe('done');
      expect(bridge).toHaveBeenCalledTimes(1);
    });

    it('skipping the tour records the skip and ends it without a celebration', () => {
      internal.startBasics_();
      const opts = internal.engine_!.options_;
      const track = vi.spyOn(internal, 'track_');
      const finish = vi.spyOn(internal, 'finishTour_').mockImplementation(() => undefined);

      opts.onFinish('skipped', null);
      expect(internal.state_.tiers.basics).toBe('skipped');
      expect(internal.state_.status).toBe('skipped');
      expect(internal.state_.stage).toBeNull();
      expect(track).toHaveBeenCalledWith('onboarding_skipped', { tier: 'basics', stepId: 'unknown' });
      expect(finish).toHaveBeenCalledWith(false);
    });
  });

  describe('startChapter_', () => {
    beforeEach(() => {
      vi.spyOn(internal, 'openHub_').mockImplementation(() => undefined);
    });

    it('ignores an unknown chapter', () => {
      const track = vi.spyOn(internal, 'track_');

      internal.startChapter_('nope', true);
      expect(track).not.toHaveBeenCalled();
      expect(internal.engine_).toBeNull();
    });

    it('marks the chapter in progress and tracks the start', () => {
      const track = vi.spyOn(internal, 'track_');

      internal.startChapter_('time', true);
      expect(internal.state_.powerChapters.time.status).toBe('in-progress');
      expect(internal.state_.tiers.power).toBe('in-progress');
      expect(track).toHaveBeenCalledWith('onboarding_chapter_started', { chapterId: 'time' });
    });

    it('resumes a chapter left mid-way but restarts a finished one', () => {
      internal.state_.powerChapters.time.status = 'skipped';
      internal.state_.powerChapters.time.stepId = 't3-jump-to-moment';
      internal.startChapter_('time', false);
      expect(internal.engine_?.currentStep?.id).toBe('t3-jump-to-moment');
      internal.state_.powerChapters.time.status = 'done';
      internal.startChapter_('time', false);
      expect(internal.engine_?.currentStep?.id).toBe('t1-speed-up');
    });

    it('step callbacks save progress and track completions only for next and action', () => {
      internal.startChapter_('time', true);
      const opts = internal.engine_!.options_;
      const track = vi.spyOn(internal, 'track_');

      opts.onStepShown(step('t2-pause-rewind'), 1, 6);
      expect(internal.state_.powerChapters.time.stepId).toBe('t2-pause-rewind');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_viewed', { tier: 'power', chapterId: 'time', stepId: 't2-pause-rewind', index: 1, total: 6 });
      opts.onStepExit(step('t2-pause-rewind'), 'action');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_completed', { tier: 'power', chapterId: 'time', stepId: 't2-pause-rewind', mode: 'action' });
      opts.onStepExit(step('t2-pause-rewind'), 'next');
      expect(track).toHaveBeenLastCalledWith('onboarding_step_completed', { tier: 'power', chapterId: 'time', stepId: 't2-pause-rewind', mode: 'next' });
      track.mockClear();
      opts.onStepExit(step('t2-pause-rewind'), 'back');
      expect(track).not.toHaveBeenCalled();
    });

    it('completing a chapter marks it done and returns to the hub', () => {
      internal.startChapter_('time', true);
      const opts = internal.engine_!.options_;
      const track = vi.spyOn(internal, 'track_');

      opts.onFinish('completed', 't6-back-to-now');
      expect(internal.engine_).toBeNull();
      expect(internal.state_.powerChapters.time.status).toBe('done');
      expect(internal.state_.powerChapters.time.stepId).toBeNull();
      expect(internal.state_.powerChapters.time.completedAt).toBeGreaterThan(0);
      expect(track).toHaveBeenCalledWith('onboarding_chapter_completed', { chapterId: 'time' });
      expect(internal.openHub_).toHaveBeenCalledWith(true);
    });

    it('skipping a chapter remembers where it stopped', () => {
      internal.startChapter_('time', false);
      const opts = internal.engine_!.options_;
      const track = vi.spyOn(internal, 'track_');

      opts.onFinish('skipped', 't4-time-slider');
      expect(internal.state_.powerChapters.time.status).toBe('skipped');
      expect(internal.state_.powerChapters.time.stepId).toBe('t4-time-slider');
      expect(track).toHaveBeenCalledWith('onboarding_chapter_skipped', { chapterId: 'time', stepId: 't4-time-slider' });
      expect(internal.openHub_).toHaveBeenCalledWith(false);
      opts.onFinish('skipped', null);
      expect(track).toHaveBeenLastCalledWith('onboarding_chapter_skipped', { chapterId: 'time', stepId: 'unknown' });
    });
  });

  describe('wireChecklistMenu_', () => {
    const mountButtons = () => {
      for (const id of ['onboarding-restart-tour', 'onboarding-start-power', 'onboarding-restore-card']) {
        document.getElementById(id)?.remove();
      }
      document.body.insertAdjacentHTML(
        'beforeend',
        '<button id="onboarding-restart-tour"></button><button id="onboarding-start-power"></button><button id="onboarding-restore-card"></button>'
      );
    };

    it('wires restart, power tour and restore buttons', () => {
      const hideSideMenus = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ hideSideMenus, pluginDrawer: { open: vi.fn() } } as never);
      const restart = vi.spyOn(plugin, 'restartTour').mockImplementation(() => undefined);
      const power = vi.spyOn(plugin, 'startPowerTour').mockImplementation(() => undefined);
      const restore = vi.spyOn(plugin, 'restoreCard').mockImplementation(() => undefined);

      mountButtons();
      internal.wireChecklistMenu_();
      (document.getElementById('onboarding-restart-tour') as HTMLElement).click();
      expect(hideSideMenus).toHaveBeenCalledTimes(1);
      expect(restart).toHaveBeenCalledTimes(1);
      (document.getElementById('onboarding-start-power') as HTMLElement).click();
      expect(hideSideMenus).toHaveBeenCalledTimes(2);
      expect(power).toHaveBeenCalledWith(true);
      (document.getElementById('onboarding-restore-card') as HTMLElement).click();
      expect(restore).toHaveBeenCalledTimes(1);
      expect(hideSideMenus).toHaveBeenCalledTimes(2);
    });

    it('still runs the action when the ui manager is unavailable', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(undefined as never);
      const restart = vi.spyOn(plugin, 'restartTour').mockImplementation(() => undefined);

      mountButtons();
      internal.wireChecklistMenu_();
      (document.getElementById('onboarding-restart-tour') as HTMLElement).click();
      expect(restart).toHaveBeenCalledTimes(1);
    });
  });
});
