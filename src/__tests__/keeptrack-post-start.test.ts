import { SplashScreen } from '@app/app/ui/splash-screen';
import { UiManager } from '@app/app/ui/ui-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { KeepTrack } from '@app/keeptrack';
import { settingsManager } from '@app/settings/settings';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const kt = KeepTrack as Any;
const makeThread = (code: string, state: { isEssential: boolean; isReady: boolean; isDisabled?: boolean; hasStarted?: boolean }) => ({
  WEB_WORKER_CODE: code,
  hasStarted: false,
  isDisabled: false,
  disableDueToStall: vi.fn(),
  ...state,
});
const makeApp = (): Any => Object.create(KeepTrack.prototype);

describe('KeepTrack boot steps', () => {
  beforeEach(() => {
    setupDefaultHtml();
    vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    vi.spyOn(kt, 'reportWorkerBootFailure_').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    settingsManager.onLoadCb = null as unknown as typeof settingsManager.onLoadCb;
    settingsManager.isDisableCanvas = false;
  });

  describe('postStart_ with no workers registered (F-020)', () => {
    it('lets the UI image pass run first: completes on the 100 ms retry, not the first call', () => {
      vi.useFakeTimers();
      vi.spyOn(UiManager, 'postStart').mockImplementation(() => undefined);
      const app = makeApp();

      Object.defineProperty(app, 'threads', { value: [] });
      app.postStartElapsed_ = 0;
      app.essentialsReadyAtMs_ = -1;
      app.completeBoot_ = vi.fn();

      app.postStart_();
      expect(app.completeBoot_).not.toHaveBeenCalled();

      vi.advanceTimersByTime(150);
      expect(app.completeBoot_).toHaveBeenCalledTimes(1);
    });
  });

  describe('noteEssentialsReady_', () => {
    it('records the elapsed time only the first time essentials are ready', () => {
      const app = makeApp();

      app.essentialsReadyAtMs_ = -1;
      app.postStartElapsed_ = 300;
      app.noteEssentialsReady_(false);
      expect(app.essentialsReadyAtMs_).toBe(-1);
      app.noteEssentialsReady_(true);
      expect(app.essentialsReadyAtMs_).toBe(300);
      app.postStartElapsed_ = 900;
      app.noteEssentialsReady_(true);
      expect(app.essentialsReadyAtMs_).toBe(300);
    });
  });

  describe('dropStalledOptionalWorkers_', () => {
    it('disables only the unready, still-enabled optional workers and reports a degraded boot', () => {
      const app = makeApp();
      const stalled = makeThread('js/orbit.js', { isEssential: false, isReady: false });
      const ready = makeThread('js/ready.js', { isEssential: false, isReady: true });
      const disabled = makeThread('js/off.js', { isEssential: false, isReady: false, isDisabled: true });

      app.postStartElapsed_ = 12100;
      app.dropStalledOptionalWorkers_([stalled, ready, disabled]);

      expect(stalled.disableDueToStall).toHaveBeenCalledTimes(1);
      expect(ready.disableDueToStall).not.toHaveBeenCalled();
      expect(disabled.disableDueToStall).not.toHaveBeenCalled();
      expect(errorManagerInstance.warn).toHaveBeenCalledTimes(1);
      expect(kt.reportWorkerBootFailure_).toHaveBeenCalledWith('degraded', [stalled], 12100);
    });

    it('does nothing when no optional worker is stalled', () => {
      const app = makeApp();

      app.dropStalledOptionalWorkers_([makeThread('js/ready.js', { isEssential: false, isReady: true })]);

      expect(errorManagerInstance.warn).not.toHaveBeenCalled();
      expect(kt.reportWorkerBootFailure_).not.toHaveBeenCalled();
    });
  });

  describe('failStalledEssentialWorkers_', () => {
    it('reports a self-heal reload and skips the failure screen when the reload starts', () => {
      const app = makeApp();
      const stalled = makeThread('js/pos.js', { isEssential: true, isReady: false });
      const ready = makeThread('js/ok.js', { isEssential: true, isReady: true });

      app.postStartElapsed_ = 30000;
      vi.spyOn(kt, 'isWorkerSelfHealAvailable_').mockReturnValue(true);
      vi.spyOn(kt, 'tryWorkerSelfHeal_').mockReturnValue(true);
      const show = vi.spyOn(SplashScreen, 'showBootFailure').mockImplementation(() => undefined);

      app.failStalledEssentialWorkers_([stalled, ready]);

      expect(kt.reportWorkerBootFailure_).toHaveBeenCalledWith('self-heal-reload', [stalled], 30000);
      expect(show).not.toHaveBeenCalled();
    });

    it('shows the boot failure screen with the unready workers once self-heal already ran', () => {
      const app = makeApp();
      const stalled = makeThread('js/pos.js', { isEssential: true, isReady: false });

      app.postStartElapsed_ = 30000;
      vi.spyOn(kt, 'isWorkerSelfHealAvailable_').mockReturnValue(false);
      vi.spyOn(kt, 'tryWorkerSelfHeal_').mockReturnValue(false);
      const show = vi.spyOn(SplashScreen, 'showBootFailure').mockImplementation(() => undefined);

      app.failStalledEssentialWorkers_([stalled]);

      expect(kt.reportWorkerBootFailure_).toHaveBeenCalledWith('boot-failure', [stalled], 30000);
      expect(show).toHaveBeenCalledWith('js/pos.js');
    });
  });

  describe('completeBoot_', () => {
    // completeBoot_ attaches window listeners; record and remove them so they do not leak into other tests.
    const attached: Array<[string, EventListenerOrEventListenerObject]> = [];
    const realAdd = window.addEventListener.bind(window);

    beforeEach(() => {
      vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
        attached.push([type, fn]);
        realAdd(type, fn, opts as AddEventListenerOptions);
      }) as typeof window.addEventListener);
    });

    afterEach(() => {
      for (const [type, fn] of attached.splice(0)) {
        window.removeEventListener(type, fn);
      }
    });

    it('emits the ready events in order, runs onLoadCb, hides the canvas holder and the splash', () => {
      const app = makeApp();
      const initMenuController = vi.fn();
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
      const hide = vi.spyOn(SplashScreen, 'hideSplashScreen').mockImplementation(() => undefined);
      const clear = vi.spyOn(kt, 'clearWorkerSelfHealFlag_').mockImplementation(() => undefined);
      const onLoadCb = vi.fn();
      const canvasHolder = document.getElementById('keeptrack-canvas')!;

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ initMenuController } as unknown as UiManager);
      settingsManager.isDisableCanvas = true;
      settingsManager.onLoadCb = onLoadCb;

      app.completeBoot_();

      expect(emit.mock.calls.map((c) => c[0])).toEqual([EventBusEvent.uiManagerFinal, EventBusEvent.resize, EventBusEvent.onKeepTrackReady]);
      expect(initMenuController).toHaveBeenCalledTimes(1);
      expect(canvasHolder.style.display).toBe('none');
      expect(onLoadCb).toHaveBeenCalledTimes(1);
      expect(app.isInitialized).toBe(true);
      expect(app.isReady).toBe(true);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(hide).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('offline'));
      expect(emit).toHaveBeenCalledWith(EventBusEvent.connectivityChange, true);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.connectivityChange, false);
    });

    it('re-applies what another tab switched during start-up before the ready event, so the first save stores no stale value', () => {
      const app = makeApp();
      const order: string[] = [];

      vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(((event: EventBusEvent) => {
        order.push(String(event));
      }) as never);
      vi.spyOn(PersistenceManager.getInstance(), 'completeStartup').mockImplementation(() => {
        order.push('completeStartup');
      });
      vi.spyOn(SplashScreen, 'hideSplashScreen').mockImplementation(() => undefined);
      vi.spyOn(kt, 'clearWorkerSelfHealFlag_').mockImplementation(() => undefined);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ initMenuController: vi.fn() } as unknown as UiManager);

      app.completeBoot_();

      expect(order.indexOf('completeStartup')).toBeGreaterThan(order.indexOf(String(EventBusEvent.uiManagerFinal)));
      expect(order.indexOf('completeStartup')).toBeLessThan(order.indexOf(String(EventBusEvent.onKeepTrackReady)));
    });

    it('leaves the canvas holder visible when the canvas is not disabled', () => {
      const app = makeApp();

      vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
      vi.spyOn(SplashScreen, 'hideSplashScreen').mockImplementation(() => undefined);
      vi.spyOn(kt, 'clearWorkerSelfHealFlag_').mockImplementation(() => undefined);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ initMenuController: vi.fn() } as unknown as UiManager);
      const canvasHolder = document.getElementById('keeptrack-canvas')!;
      canvasHolder.style.display = '';

      app.completeBoot_();

      expect(canvasHolder.style.display).toBe('');
    });
  });

  describe('postStart_', () => {
    const run = (threads: Any[], elapsed: number, readyAt = -1) => {
      const app = makeApp();

      Object.defineProperty(app, 'threads', { value: threads });
      app.postStartElapsed_ = elapsed;
      app.essentialsReadyAtMs_ = readyAt;
      vi.spyOn(UiManager, 'postStart').mockImplementation(() => undefined);
      vi.useFakeTimers();
      const complete = vi.spyOn(app, 'completeBoot_').mockImplementation(() => undefined);
      const drop = vi.spyOn(app, 'dropStalledOptionalWorkers_').mockImplementation(() => undefined);
      const fail = vi.spyOn(app, 'failStalledEssentialWorkers_').mockImplementation(() => undefined);
      const again = vi.spyOn(app, 'postStart_');

      app.postStart_();

      return { app, complete, drop, fail, again };
    };

    it('completes the boot when every essential is ready and optional workers are ready or disabled', () => {
      const { complete, again } = run([makeThread('a', { isEssential: true, isReady: true }), makeThread('b', { isEssential: false, isReady: false, isDisabled: true })], 0);

      expect(complete).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(500);
      expect(again).toHaveBeenCalledTimes(1);
    });

    it('polls again 100 ms later while workers are still starting', () => {
      const { app, complete, drop, fail, again } = run([makeThread('a', { isEssential: true, isReady: false })], 0);

      expect(app.postStartElapsed_).toBe(100);
      expect(complete).not.toHaveBeenCalled();
      expect(drop).not.toHaveBeenCalled();
      expect(fail).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(again).toHaveBeenCalledTimes(2);
      expect(UiManager.postStart).toHaveBeenCalledTimes(1);
    });

    it('records when essentials became ready, then drops stalled optionals after the grace period and polls again', () => {
      const first = run([makeThread('a', { isEssential: true, isReady: true }), makeThread('b', { isEssential: false, isReady: false })], 11900);

      expect(first.app.essentialsReadyAtMs_).toBe(12000);
      expect(first.drop).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(first.again).toHaveBeenCalledTimes(2);
      vi.useRealTimers();

      const second = run([makeThread('a', { isEssential: true, isReady: true }), makeThread('b', { isEssential: false, isReady: false })], 12000, 0);

      expect(second.drop).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(100);
      expect(second.again).toHaveBeenCalledTimes(2);
    });

    it('fails the essential workers past the hard deadline without polling again', () => {
      const { fail, again } = run([makeThread('a', { isEssential: true, isReady: false })], 30000);

      expect(fail).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(again).toHaveBeenCalledTimes(1);
    });

    it('gives an essential worker that runs but is slow until 90 s', () => {
      const slow = makeThread('a', { isEssential: true, isReady: false, hasStarted: true });

      expect(run([slow], 30000).fail).not.toHaveBeenCalled();
      vi.useRealTimers();
      expect(run([slow], 89800).fail).not.toHaveBeenCalled();
      vi.useRealTimers();
      expect(run([slow], 90000).fail).toHaveBeenCalledTimes(1);
    });

    it('does not wait longer when one of the essential workers never started', () => {
      const slow = makeThread('a', { isEssential: true, isReady: false, hasStarted: true });
      const dead = makeThread('b', { isEssential: true, isReady: false });

      expect(run([slow, dead], 30000).fail).toHaveBeenCalledTimes(1);
    });
  });
});
