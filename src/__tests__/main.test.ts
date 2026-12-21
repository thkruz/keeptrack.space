import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Embed = {
  isEmbedded: boolean;
  settingsOverride: Record<string, unknown>;
  install: ReturnType<typeof vi.fn>;
  resolveLicense: ReturnType<typeof vi.fn>;
};

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    // biome-ignore lint/performance/noAwaitInLoops: microtasks must drain one at a time
    await Promise.resolve();
  }
};

describe('main entry boot', () => {
  const calls: string[] = [];
  let kt: { init: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> };
  let installOfflineBanner: ReturnType<typeof vi.fn>;
  let embed: Embed;

  const loadMain = async (isEmbedded: boolean) => {
    vi.resetModules();
    calls.length = 0;
    kt = {
      init: vi.fn(() => calls.push('init')),
      run: vi.fn(() => calls.push('run')),
    };
    installOfflineBanner = vi.fn(() => calls.push('banner'));
    embed = {
      isEmbedded,
      settingsOverride: { fromEmbed: true },
      install: vi.fn(() => calls.push('install')),
      resolveLicense: vi.fn(() => Promise.resolve().then(() => calls.push('license'))),
    };
    const initCss = vi.fn(() => Promise.resolve());

    vi.doMock('@app/keeptrack', () => ({ KeepTrack: { getInstance: () => kt, initCss } }));
    vi.doMock('@app/embed/embed-install', () => ({ prepareEmbed: vi.fn(() => embed) }));
    vi.doMock('@app/locales/locales', () => ({ localesReady: Promise.resolve() }));
    vi.doMock('@app/pwa/service-worker-registration', () => ({ registerServiceWorker: vi.fn(() => calls.push('sw')) }));
    vi.doMock('@app/app/ui/offline-banner', () => ({ installOfflineBanner }));

    await import('@app/main');
    await flush();

    return { initCss };
  };

  beforeEach(() => {
    document.documentElement.removeAttribute('theme');
  });

  afterEach(() => {
    vi.doUnmock('@app/keeptrack');
    vi.doUnmock('@app/embed/embed-install');
    vi.doUnmock('@app/locales/locales');
    vi.doUnmock('@app/pwa/service-worker-registration');
    vi.doUnmock('@app/app/ui/offline-banner');
    delete (window as unknown as Record<string, unknown>).keepTrack;
    vi.resetModules();
  });

  it('boots the normal site in order and installs the offline banner', async () => {
    const { initCss } = await loadMain(false);

    expect(document.documentElement.getAttribute('theme')).toBe('dark');
    expect(embed.resolveLicense).not.toHaveBeenCalled();
    expect(kt.init).toHaveBeenCalledWith(embed.settingsOverride);
    expect(calls.slice(0, 4)).toEqual(['init', 'sw', 'banner', 'install']);
    expect(initCss).toHaveBeenCalledTimes(1);
    expect(kt.run).toHaveBeenCalledTimes(1);
    expect((window as unknown as { keepTrack: unknown }).keepTrack).toBe(kt);
  });

  it('waits for license verification in an embed and skips the offline banner', async () => {
    await loadMain(true);

    expect(embed.resolveLicense).toHaveBeenCalledTimes(1);
    expect(calls[0]).toBe('license');
    expect(calls).toContain('init');
    expect(installOfflineBanner).not.toHaveBeenCalled();
    expect(embed.install).toHaveBeenCalledTimes(1);
    expect(kt.run).toHaveBeenCalledTimes(1);
  });
});
