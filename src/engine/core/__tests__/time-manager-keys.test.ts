import { ToastMsgType } from '@app/engine/core/interfaces';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { TimeManager } from '@app/engine/core/time-manager';
import { t7e } from '@app/engine/locales/keys';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Priv = {
  slowDownKey_: () => void;
  speedUpKey_: () => void;
  stepTimeKey_: (direction: 1 | -1, amount: number) => void;
  guardTimeChange_: (change?: { timeMs?: number }) => boolean;
  applyPropRate_: (rate: number) => void;
  toastPropRate_: () => void;
  updateToggleTimeLabel_: () => void;
};

describe('TimeManager keyboard rate and step helpers', () => {
  let tm: TimeManager;
  let priv: Priv;
  let applied: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    tm = ServiceLocator.getTimeManager();
    priv = tm as unknown as Priv;
    applied = vi.fn();
    priv.applyPropRate_ = applied as unknown as Priv['applyPropRate_'];
    vi.spyOn(tm, 'calculateSimulationTime').mockReturnValue(new Date(0));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [1, (2 * 1) / 3],
    [-1, -1.5],
    [-2000, -1000],
    [-900, -1000],
    [2000, 1000],
    [0, -0.001],
    [0.0005, -0.001],
  ])('slowDownKey_ from rate %p applies %p', (rate, expected) => {
    tm.propRate = rate;
    priv.slowDownKey_();
    expect(applied).toHaveBeenCalledWith(expected);
  });

  it.each([
    [1, 1.5],
    [-1, -(2 * 1) / 3],
    [2000, 1000],
    [900, 1000],
    [-2000, -1000],
    [0, 0.001],
    [-0.0005, 0.001],
  ])('speedUpKey_ from rate %p applies %p', (rate, expected) => {
    tm.propRate = rate;
    priv.speedUpKey_();
    expect(applied).toHaveBeenCalledWith(expected);
  });

  it.each([
    ['speedUpKey_', -1, 1],
    ['slowDownKey_', 1, -1],
  ] as const)('repeated %s from rate %p crosses zero and stops at the cap', (key, from, sign) => {
    const seen: number[] = [];

    applied.mockImplementation((rate: number) => {
      tm.propRate = rate;
      seen.push(rate);
    });
    tm.propRate = from;
    for (let i = 0; i < 80; i++) {
      priv[key]();
    }

    expect(tm.propRate).toBe(sign * 1000);
    // Every press before the cap moves strictly in the key's direction
    const beforeCap = seen.slice(0, seen.indexOf(sign * 1000) + 1);

    beforeCap.reduce((previous, rate) => {
      expect((rate - previous) * sign).toBeGreaterThan(0);

      return rate;
    }, from);
  });

  it('stepTimeKey_ moves the static offset by the signed amount when the guard allows it', () => {
    const guard = vi.spyOn(priv, 'guardTimeChange_').mockReturnValue(true);
    const change = vi.spyOn(tm, 'changeStaticOffset').mockImplementation(() => undefined);

    tm.staticOffset = 1000;
    priv.stepTimeKey_(-1, 250);
    expect(change).toHaveBeenCalledWith(750);
    priv.stepTimeKey_(1, 250);
    expect(change).toHaveBeenLastCalledWith(1250);
    expect(guard.mock.calls[0][0]?.timeMs).toBeCloseTo(Date.now() + 750, -3);
  });

  it('stepTimeKey_ does nothing when the guard refuses', () => {
    vi.spyOn(priv, 'guardTimeChange_').mockReturnValue(false);
    const change = vi.spyOn(tm, 'changeStaticOffset').mockImplementation(() => undefined);

    priv.stepTimeKey_(1, 250);
    expect(change).not.toHaveBeenCalled();
    expect(tm.calculateSimulationTime).not.toHaveBeenCalled();
  });

  it.each([
    [1, ToastMsgType.normal, '1.0'],
    [0.5, ToastMsgType.standby, '0.5'],
    [5, ToastMsgType.standby, '5.0'],
    [30, ToastMsgType.caution, '30.0'],
    [100, ToastMsgType.serious, '100.0'],
  ])('toastPropRate_ at rate %p uses toast type %p', (rate, type, text) => {
    const toast = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
    tm.propRate = rate;
    priv.toastPropRate_();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][1]).toBe(type);
    expect(String(toast.mock.calls[0][0])).toContain(text);
  });

  it('updateToggleTimeLabel_ rewrites the right-click label text for paused and running clocks', () => {
    document.body.innerHTML = '<div id="toggle-time-rmb">old<span>x</span></div>';
    tm.propRate = 0;
    priv.updateToggleTimeLabel_();
    const paused = document.getElementById('toggle-time-rmb')!.childNodes[0].textContent;

    tm.propRate = 1;
    priv.updateToggleTimeLabel_();
    const running = document.getElementById('toggle-time-rmb')!.childNodes[0].textContent;

    expect(paused).toBe(t7e('rightClickMenu.startClock'));
    expect(running).toBe(t7e('rightClickMenu.pauseClock'));
    expect(running).not.toBe(paused);
  });
});

describe('TimeManager keyboard bindings', () => {
  let tm: TimeManager;
  let shortcuts: Array<{ key?: string; callback: () => void }>;

  beforeEach(() => {
    setupStandardEnvironment();
    tm = ServiceLocator.getTimeManager();
    shortcuts = [];
    vi.spyOn(KeyboardShortcutRegistry, 'register').mockImplementation(((_id: string, list: Array<{ key?: string; callback: () => void }>) => {
      shortcuts = list;

      return list;
    }) as never);
    (tm as unknown as { isKeyboardBindingsInitialized_: boolean }).isKeyboardBindingsInitialized_ = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers the eight time keys once and ignores a second initialisation', () => {
    const priv = tm as unknown as { initializeKeyboardBindings_: () => void };

    priv.initializeKeyboardBindings_();
    expect(shortcuts.map((shortcut) => shortcut.key)).toEqual(['t', ',', '.', '<', '>', '/', '=', '-']);
    shortcuts = [];
    priv.initializeKeyboardBindings_();
    expect(shortcuts).toEqual([]);
  });

  it('routes each key to its helper and skips it when the guard refuses', () => {
    const priv = tm as unknown as Record<string, (...args: unknown[]) => unknown>;
    const slow = vi.spyOn(priv, 'slowDownKey_' as never).mockImplementation(() => undefined as never);
    const fast = vi.spyOn(priv, 'speedUpKey_' as never).mockImplementation(() => undefined as never);
    const step = vi.spyOn(priv, 'stepTimeKey_' as never).mockImplementation(() => undefined as never);
    const apply = vi.spyOn(priv, 'applyPropRate_' as never).mockImplementation(() => undefined as never);
    const change = vi.spyOn(tm, 'changeStaticOffset').mockImplementation(() => undefined);
    const guard = vi.spyOn(priv, 'guardTimeChange_' as never);

    vi.spyOn(tm, 'calculateSimulationTime').mockReturnValue(new Date(0));
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast: vi.fn() } as never);
    priv.initializeKeyboardBindings_();
    const press = (key: string) => shortcuts.find((shortcut) => shortcut.key === key)!.callback();

    guard.mockReturnValue(true as never);
    press(',');
    press('.');
    press('<');
    press('>');
    press('=');
    press('-');
    press('t');
    expect(slow).toHaveBeenCalledTimes(1);
    expect(fast).toHaveBeenCalledTimes(1);
    expect(step.mock.calls).toEqual([
      [-1, settingsManager.changeTimeWithKeyboardAmountBig],
      [1, settingsManager.changeTimeWithKeyboardAmountBig],
      [1, settingsManager.changeTimeWithKeyboardAmountSmall],
      [-1, settingsManager.changeTimeWithKeyboardAmountSmall],
    ]);
    expect(change).toHaveBeenCalledWith(0);
    tm.propRate = 1;
    press('/');
    expect(apply).toHaveBeenLastCalledWith(0);
    tm.propRate = 0;
    press('/');
    expect(apply).toHaveBeenLastCalledWith(1);

    guard.mockReturnValue(false as never);
    slow.mockClear();
    fast.mockClear();
    apply.mockClear();
    change.mockClear();
    for (const key of [',', '.', '/', 't']) {
      press(key);
    }
    expect(slow).not.toHaveBeenCalled();
    expect(fast).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });
});
