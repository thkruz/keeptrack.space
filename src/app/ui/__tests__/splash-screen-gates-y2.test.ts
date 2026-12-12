/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private SplashScreen members. */
import { SplashScreen } from '@app/app/ui/splash-screen';
import { WORKER_CACHE_BUST_KEY } from '@app/engine/threads/web-worker-thread';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { KeepTrack } from '@app/keeptrack';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flushPromises = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

describe('SplashScreen gates y2', () => {
  let previousContainerRoot: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    previousContainerRoot = KeepTrack.getInstance().containerRoot;
    KeepTrack.getInstance().containerRoot = document.body as unknown as HTMLDivElement;
    SplashScreen.initLoadingScreen(document.body);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis.navigator, 'serviceWorker');
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    KeepTrack.getInstance().containerRoot = previousContainerRoot;
  });

  describe('showBootFailure', () => {
    beforeEach(() => {
      // getEl throws on a missing id under node; the browser path returns null, which this method relies on.
      vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
    });

    it('warns, shows the failure text and adds one recovery button', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const loadStr = vi.spyOn(SplashScreen, 'loadStr').mockImplementation(() => undefined);

      SplashScreen.showBootFailure('color, orbit');
      SplashScreen.showBootFailure('color, orbit');

      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[0][0]).toContain('color, orbit');
      expect(loadStr).toHaveBeenCalledTimes(2);
      expect(document.querySelectorAll('#kt-recovery-btn')).toHaveLength(1);
      expect(getEl('logo-inner-container')!.contains(getEl('kt-recovery-btn'))).toBe(true);
    });

    it('adds nothing when the logo container is missing', () => {
      vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      vi.spyOn(SplashScreen, 'loadStr').mockImplementation(() => undefined);
      getEl('logo-inner-container')!.remove();

      SplashScreen.showBootFailure('x');

      expect(document.getElementById('kt-recovery-btn')).toBeNull();
    });

    it('runs the recovery when the button is clicked', () => {
      vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      vi.spyOn(SplashScreen, 'loadStr').mockImplementation(() => undefined);
      const recover = vi.spyOn(SplashScreen as never, 'recoverAndReload_' as never).mockImplementation(() => undefined as never);

      SplashScreen.showBootFailure('x');
      getEl('kt-recovery-btn')!.click();

      expect(recover).toHaveBeenCalledTimes(1);
    });
  });

  describe('recoverAndReload_', () => {
    it('busts the worker cache, resets settings, clears caches, unregisters workers and reloads', async () => {
      const reload = vi.fn();
      const del = vi.fn(() => Promise.resolve(true));
      const unregister = vi.fn(() => Promise.resolve(true));
      const reset = vi.spyOn(SplashScreen as never, 'resetDisplaySettings_' as never).mockImplementation(() => undefined as never);

      vi.stubGlobal('location', { reload });
      vi.stubGlobal('caches', { keys: () => Promise.resolve(['a', 'b']), delete: del });
      Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: { getRegistrations: () => Promise.resolve([{ unregister }]) } });

      SplashScreen['recoverAndReload_']();
      await flushPromises();

      expect(globalThis.sessionStorage.getItem(WORKER_CACHE_BUST_KEY)).not.toBeNull();
      expect(reset).toHaveBeenCalledTimes(1);
      expect(del.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['a', 'b']);
      expect(unregister).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('still reloads when the cache clear fails', async () => {
      const reload = vi.fn();

      vi.spyOn(SplashScreen as never, 'resetDisplaySettings_' as never).mockImplementation(() => undefined as never);
      vi.stubGlobal('location', { reload });
      vi.stubGlobal('caches', { keys: () => Promise.reject(new Error('denied')), delete: vi.fn() });

      SplashScreen['recoverAndReload_']();
      await flushPromises();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('survives a sessionStorage that throws and a reload that throws', async () => {
      const reload = vi.fn(() => {
        throw new Error('no reload');
      });
      const reset = vi.spyOn(SplashScreen as never, 'resetDisplaySettings_' as never).mockImplementation(() => undefined as never);

      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      vi.stubGlobal('location', { reload });
      vi.stubGlobal('caches', undefined);

      SplashScreen['recoverAndReload_']();
      await flushPromises();

      expect(reset).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  describe('loadImages', () => {
    afterEach(() => {
      settingsManager.splashScreenList = null as never;
    });

    it('sets a cover background on the loading screen and preloads the rest after three minutes', () => {
      settingsManager.splashScreenList = null as never;
      SplashScreen['splashScreenImgList_'] = ['/img/a.jpg', '/img/b.jpg'];
      const loading = getEl('loading-screen')!;

      SplashScreen.loadImages();

      expect(loading.style.backgroundImage).toMatch(/\/img\/[ab]\.jpg/u);
      expect(loading.style.backgroundSize).toBe('cover');
      expect(loading.style.backgroundRepeat).toBe('no-repeat');

      const srcs: string[] = [];
      const OriginalImage = globalThis.Image;

      vi.stubGlobal(
        'Image',
        class {
          set src(v: string) {
            srcs.push(v);
          }
        }
      );
      vi.advanceTimersByTime(3 * 60 * 1000);
      vi.stubGlobal('Image', OriginalImage);

      expect(srcs).toEqual(['/img/a.jpg', '/img/b.jpg']);
    });

    it('does nothing when the filtered list leaves no images', () => {
      settingsManager.splashScreenList = ['no-such-wallpaper'] as never;
      const loading = getEl('loading-screen')!;

      loading.style.backgroundImage = '';
      SplashScreen.loadImages();

      expect(SplashScreen['splashScreenImgList_']).toHaveLength(0);
      expect(loading.style.backgroundImage).toBe('');
    });
  });
});
