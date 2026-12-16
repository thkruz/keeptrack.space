import { WORKER_CACHE_BUST_KEY } from '@app/engine/threads/web-worker-thread';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { KeepTrack } from '@app/keeptrack';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const FLAG = 'kt-worker-self-heal-tried';
const kt = KeepTrack as Any;

describe('KeepTrack gates x7', () => {
  beforeEach(() => {
    setupDefaultHtml();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  describe('worker self-heal helpers', () => {
    it('reports the self-heal as available while the flag is unset', () => {
      expect(kt.isWorkerSelfHealAvailable_()).toBe(true);
      sessionStorage.setItem(FLAG, '1');
      expect(kt.isWorkerSelfHealAvailable_()).toBe(false);
    });

    it('reports it unavailable when session storage is missing or throws', () => {
      vi.stubGlobal('sessionStorage', undefined);
      expect(kt.isWorkerSelfHealAvailable_()).toBe(false);
      vi.unstubAllGlobals();
      vi.stubGlobal('sessionStorage', {
        getItem: () => {
          throw new Error('denied');
        },
      });
      expect(kt.isWorkerSelfHealAvailable_()).toBe(false);
    });

    it('reloads once with a cache-bust stamp and sets the guard flag', () => {
      const reload = vi.fn();
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      vi.stubGlobal('location', { reload });
      expect(kt.tryWorkerSelfHeal_()).toBe(true);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(FLAG)).toBe('1');
      expect(Number(sessionStorage.getItem(WORKER_CACHE_BUST_KEY))).toBeGreaterThan(0);
    });

    it('never reloads a second time in the same session', () => {
      const reload = vi.fn();

      vi.stubGlobal('location', { reload });
      sessionStorage.setItem(FLAG, '1');
      expect(kt.tryWorkerSelfHeal_()).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(WORKER_CACHE_BUST_KEY)).toBeNull();
    });

    it('returns false without storage or when the reload throws', () => {
      vi.stubGlobal('sessionStorage', undefined);
      expect(kt.tryWorkerSelfHeal_()).toBe(false);
      vi.unstubAllGlobals();
      vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      vi.stubGlobal('location', {
        reload: () => {
          throw new Error('blocked');
        },
      });
      expect(kt.tryWorkerSelfHeal_()).toBe(false);
    });

    it('clears the guard flag, and tolerates storage that throws', () => {
      sessionStorage.setItem(FLAG, '1');
      kt.clearWorkerSelfHealFlag_();
      expect(sessionStorage.getItem(FLAG)).toBeNull();
      vi.stubGlobal('sessionStorage', {
        removeItem: () => {
          throw new Error('denied');
        },
      });
      expect(() => kt.clearWorkerSelfHealFlag_()).not.toThrow();
    });
  });

  describe('showErrorCode', () => {
    let warn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    });

    it('writes message, line and stack into the loader text and warns', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="loader-text"></div>');
      const err = Object.assign(new Error('kaboom'), { lineNumber: 42 });

      kt.showErrorCode(err);
      const html = document.getElementById('loader-text')!.innerHTML;

      expect(html).toContain('kaboom<br>');
      expect(html).toContain('42');
      expect(html).toContain('Error: kaboom');
      expect(warn).toHaveBeenCalledWith('kaboom');
    });

    it('omits the line and stack sections when the error has none', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="loader-text"></div>');
      kt.showErrorCode({ message: 'plain', lineNumber: 0 });
      expect(document.getElementById('loader-text')!.innerHTML).toBe('plain<br>');
    });

    it('warns from the fallback branch, and again outside Node, when there is no loader element', () => {
      const original = Object.getOwnPropertyDescriptor(process, 'release')!;

      for (const el of document.querySelectorAll('#loader-text')) {
        el.remove();
      }
      Object.defineProperty(process, 'release', { value: { name: '' }, configurable: true });
      try {
        kt.showErrorCode({ message: 'no loader', lineNumber: 0 });
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenLastCalledWith('no loader');
      } finally {
        Object.defineProperty(process, 'release', original);
      }
    });

    it('warns once under Node when the loader element exists', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="loader-text"></div>');
      kt.showErrorCode({ message: 'node run', lineNumber: 0 });
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('initCss', () => {
    it('prints the logo outside Node and completes with CSS enabled', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const original = Object.getOwnPropertyDescriptor(process, 'release')!;

      Object.defineProperty(process, 'release', { value: { name: '' }, configurable: true });
      try {
        settingsManager.isDisableCss = false;
        await expect(KeepTrack.initCss()).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledTimes(1);
        expect(String(log.mock.calls[0][0])).toContain('keeptrack.space');
      } finally {
        Object.defineProperty(process, 'release', original);
      }
    });

    it('does not print the logo under Node', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

      settingsManager.isDisableCss = false;
      await KeepTrack.initCss();
      expect(log).not.toHaveBeenCalled();
    });

    it('loads the limited UI stylesheet when CSS is disabled', async () => {
      settingsManager.isDisableCss = true;
      settingsManager.enableLimitedUI = true;
      await expect(KeepTrack.initCss()).resolves.toBeUndefined();
      settingsManager.isDisableCss = false;
      settingsManager.enableLimitedUI = false;
    });

    it('does nothing when CSS is disabled and the limited UI is off', async () => {
      settingsManager.isDisableCss = true;
      settingsManager.enableLimitedUI = false;
      await expect(KeepTrack.initCss()).resolves.toBeUndefined();
      settingsManager.isDisableCss = false;
    });
  });
});
