import * as apiFetchMod from '@app/app/data/api-fetch';
import { getCatalogFreshness, isCatalogOld, medianEpochMs, setCatalogFreshness } from '@app/app/data/catalog-freshness';
import { CatalogLoader } from '@app/app/data/catalog-loader';
import { getCatalogProvenance } from '@app/app/data/catalog-provenance';
import { orgDataService } from '@app/app/data/catalogs/org-data-service';
import { SatCruncherThreadManager } from '@app/app/threads/sat-cruncher-thread-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CL = CatalogLoader as any;

const makeSettings = (over: Record<string, unknown> = {}) => ({
  dataSources: {
    tle: 'https://api.keeptrack.space/v4/sats',
    tleDebris: 'https://example.test/debris',
    externalTLEs: '',
    externalTLEsOnly: false,
    isSupplementExternal: false,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...((over.dataSources as any) ?? {}),
  },
  limitSats: '',
  isUseDebrisCatalog: false,
  offlineMode: false,
  isEnableJscCatalog: false,
  isDisableExtraCatalog: true,
  isDisableAsciiCatalog: true,
  installDirectory: '/',
  ...over,
});

const okResponse = (body: unknown = [], text = '') => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve(body),
  text: () => Promise.resolve(text),
});

describe('CatalogLoader.load orchestration', () => {
  let parseSpy: ReturnType<typeof vi.spyOn>;
  let apiFetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    vi.spyOn(orgDataService, 'init').mockImplementation(() => undefined as never);
    parseSpy = vi.spyOn(CatalogLoader, 'parse').mockResolvedValue(undefined as never);
    apiFetchSpy = vi.spyOn(apiFetchMod, 'apiFetch').mockResolvedValue(okResponse() as never);
    // Default fetch returns not-ok so the ascii/external getters short-circuit.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(okResponse()))
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const setSettings = (over: Record<string, unknown> = {}) => {
    const s = makeSettings(over);

    window.settingsManager = s as never;
    (globalThis as { settingsManager?: unknown }).settingsManager = s;
  };

  it('defers optional organisation data until the scene is visible and starts it only once', async () => {
    setSettings();
    const splash = document.createElement('div');

    splash.id = 'loading-screen';
    document.body.prepend(splash);
    try {
      await CatalogLoader.load();
      expect(parseSpy).toHaveBeenCalled();
      expect(orgDataService.init).not.toHaveBeenCalled();
      EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
      EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
      expect(orgDataService.init).toHaveBeenCalledTimes(1);
    } finally {
      splash.remove();
    }
  });

  it('loads the primary catalog by default and rewrites the api URL with format', async () => {
    setSettings({ limitSats: '25544' });

    await CatalogLoader.load();

    expect(apiFetchSpy).toHaveBeenCalled();
    // The api.keeptrack.space URL gets the limitSats + ?format=keeptrack suffix.
    expect(apiFetchSpy.mock.calls[0][0] as string).toContain('format=keeptrack');
    expect(parseSpy).toHaveBeenCalled();
  });

  it.each([200, 401])('downloads during graphics startup but waits for the scene before parsing (HTTP %i)', async (status) => {
    setSettings();
    const json = vi.fn().mockResolvedValue([]);
    const response = { ...okResponse(), json };

    apiFetchSpy.mockResolvedValue({ ...response, status, ok: status === 200 } as never);
    vi.mocked(fetch).mockResolvedValue(response as never);
    let finish!: () => void;
    const sceneReady = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const loaded = CatalogLoader.load(sceneReady);

    await vi.waitFor(() => expect(json).toHaveBeenCalledOnce());
    expect(parseSpy).not.toHaveBeenCalled();
    finish();
    await loaded;
    expect(parseSpy).toHaveBeenCalledOnce();
    expect(apiFetchSpy).toHaveBeenCalledOnce();
  });

  it('loads external-only when externalTLEsOnly is set', async () => {
    setSettings({ dataSources: { externalTLEs: 'https://x/tle', externalTLEsOnly: true } });

    await CatalogLoader.load();

    expect(parseSpy).toHaveBeenCalled();
    // Without isSupplementExternal it parses the external catalog directly (no apiFetch).
    expect(apiFetchSpy).not.toHaveBeenCalled();
  });

  it('supplements the external catalog with the keeptrack db when isSupplementExternal', async () => {
    setSettings({ dataSources: { externalTLEs: 'https://x/tle', externalTLEsOnly: true, isSupplementExternal: true } });

    await CatalogLoader.load();

    expect(apiFetchSpy).toHaveBeenCalled();
    expect(parseSpy).toHaveBeenCalled();
  });

  it('loads the debris catalog when isUseDebrisCatalog is set', async () => {
    setSettings({ isUseDebrisCatalog: true });

    await CatalogLoader.load();

    expect(apiFetchSpy.mock.calls[0][0] as string).toContain('debris');
  });

  it('loads from the install directory in offline mode', async () => {
    setSettings({ offlineMode: true });

    await CatalogLoader.load();

    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tle/tle.json'));
    expect(parseSpy).toHaveBeenCalled();
  });

  it.each([401, 429, 500])('falls back to the offline catalog when the primary fetch returns %i', async (status) => {
    apiFetchSpy.mockResolvedValue({ ...okResponse(), ok: false, status } as never);
    setSettings();

    await CatalogLoader.load();

    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tle/tle.json'));
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  describe('catalog freshness', () => {
    const NOW = Date.UTC(2026, 11, 27);
    const row = (epoch: string) => ({ tle1: `1 25544U 98067A   ${epoch}  .00007976  00000-0  15510-3 0  9996`, tle2: '' });
    const march = [row('26068.50000000'), row('26068.70691881'), row('26364.00000000')];

    afterEach(() => setCatalogFreshness(null));

    it('takes the median epoch, so one planned epoch in the future does not hide old data', () => {
      expect(medianEpochMs(march)).toBeCloseTo(Date.UTC(2026, 0, 1) + 67.70691881 * 86_400_000, -1);
      expect(medianEpochMs([{}, null, row('bad')])).toBeNull();
      expect(medianEpochMs({ error: 'x' })).toBeNull();
    });

    it('marks the bundled copy as an old fallback, and a good live load as fresh', async () => {
      apiFetchSpy.mockResolvedValue({ ...okResponse(), ok: false, status: 401 } as never);
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(okResponse(march)))
      );
      setSettings();
      await CatalogLoader.load();
      expect(getCatalogFreshness()).toMatchObject({ isFallback: true, isChosenOffline: false });
      expect(isCatalogOld(NOW)).toBe(true);

      apiFetchSpy.mockResolvedValue(okResponse([row('26360.50000000')]) as never);
      await CatalogLoader.load();
      expect(getCatalogFreshness()).toMatchObject({ isFallback: false });
      expect(isCatalogOld(NOW)).toBe(false);
    });

    it('keeps which catalog was loaded, and forgets it when the next one is not ours', async () => {
      const headers = new Headers({ ETag: '"0123456789abcdef"', 'X-Data-Updated-At': '2026-12-30T13:00:00.000Z' });

      apiFetchSpy.mockResolvedValue({ ...okResponse(march), headers } as never);
      setSettings();
      await CatalogLoader.load();
      expect(getCatalogProvenance()).toMatchObject({ snapshotId: '0123456789ab', isBundledCopy: false });

      parseSpy.mockRestore();
      vi.spyOn(CatalogLoader, 'filterTLEDatabase').mockResolvedValue(undefined as never);
      await CatalogLoader.parse({}).catch(() => undefined);
      expect(getCatalogProvenance()).toBeNull();
    });

    it('calls an old copy from the live address old too, and offline mode a choice', async () => {
      apiFetchSpy.mockResolvedValue(okResponse(march) as never);
      setSettings();
      await CatalogLoader.load();
      expect(getCatalogFreshness()).toMatchObject({ isFallback: false, isChosenOffline: false });
      expect(isCatalogOld(NOW)).toBe(true);

      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(okResponse(march)))
      );
      setSettings({ offlineMode: true });
      await CatalogLoader.load();
      expect(getCatalogFreshness()).toMatchObject({ isFallback: false, isChosenOffline: true });
    });
  });

  it('falls back to the offline catalog when the primary fetch rejects', async () => {
    apiFetchSpy.mockRejectedValue(new TypeError('NetworkError'));
    setSettings();

    await CatalogLoader.load();

    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tle/tle.json'));
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it('uses the offline catalog if the connection drops while reading the body', async () => {
    apiFetchSpy.mockResolvedValue({ ...okResponse(), json: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) } as never);
    setSettings();

    await CatalogLoader.load();

    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('tle/tle.json'));
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it('does not fall back when the primary fetch returns 200', async () => {
    setSettings();

    await CatalogLoader.load();

    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('tle/tle.json'));
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it('skips vimpel on any non-ok vimpel response', async () => {
    apiFetchSpy.mockImplementation((async (url: string) => (url.includes('vimpel') ? { ...okResponse(), ok: false, status: 429 } : okResponse())) as never);
    setSettings({ isEnableJscCatalog: true, dataSources: { vimpel: 'https://api.test/vimpel' } });

    await CatalogLoader.load();

    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('vimpel.json'));
  });

  describe('live catalog swap', () => {
    it('at boot (nothing propagated yet) loads directly, without the swap scaffolding', async () => {
      setSettings({ cruncherReady: false });
      const reloadSpy = vi.spyOn(CL, 'reloadWith_');

      await CatalogLoader.load();

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(parseSpy).toHaveBeenCalled();
    });

    it('after boot routes through the reload scaffolding (deselect, rebuild, catalogReloaded)', async () => {
      setSettings({ cruncherReady: true });
      const reloadSpy = vi.spyOn(CL, 'reloadWith_').mockImplementation(async (runParse: unknown) => {
        await (runParse as () => Promise<void>)();
      });

      await CatalogLoader.load();

      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(parseSpy).toHaveBeenCalledTimes(1);
    });

    it('the scaffolding deselects and emits catalogReloaded only once the new positions arrive', async () => {
      const { EventBus } = await import('@app/engine/events/event-bus');
      const { EventBusEvent } = await import('@app/engine/events/event-bus-events');
      const { PluginRegistry } = await import('@app/engine/core/plugin-registry');
      const { ServiceLocator } = await import('@app/engine/core/service-locator');

      setSettings({ cruncherReady: true });
      const selectSat = vi.fn();

      mockSelection({ selectSat });
      const orbitManager = ServiceLocator.getOrbitManager();

      for (const fn of ['clearSelectOrbit', 'clearHoverOrbit', 'clearInViewOrbit', 'resetForCatalogSwap'] as const) {
        vi.spyOn(orbitManager, fn as never).mockImplementation((() => undefined) as never);
      }
      (orbitManager as unknown as { orbitCache: Map<number, unknown> }).orbitCache = new Map();
      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId: vi.fn() } as never);
      vi.spyOn(ServiceLocator.getDotsManager(), 'resetForCatalogSwap').mockImplementation(() => undefined as never);
      vi.spyOn(ServiceLocator.getDotsManager(), 'initBuffers').mockImplementation(() => undefined as never);
      vi.spyOn(ServiceLocator.getColorSchemeManager(), 'resetForCatalogSwap').mockImplementation(() => undefined as never);
      const reloaded = vi.fn();

      EventBus.getInstance().on(EventBusEvent.catalogReloaded, reloaded);

      await CatalogLoader.load();

      expect(selectSat).toHaveBeenCalledWith(-1);
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(reloaded).not.toHaveBeenCalled();

      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);

      expect(reloaded).toHaveBeenCalledTimes(1);
    });
  });
});

describe('CatalogLoader.getAdditionalCatalogs_', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(okResponse()))
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns extraSats only in offline mode with the extra catalog enabled', () => {
    const result = CL.getAdditionalCatalogs_(makeSettings({ offlineMode: true, isDisableExtraCatalog: false }));

    expect(result.extraSats).not.toBeNull();
  });

  it('returns asciiCatalog when external TLEs are off and ascii is enabled', () => {
    const result = CL.getAdditionalCatalogs_(makeSettings({ isDisableAsciiCatalog: false }));

    expect(result.asciiCatalog).not.toBeNull();
  });

  it('returns jsCatalog when the JSC catalog is enabled', () => {
    const result = CL.getAdditionalCatalogs_(makeSettings({ isEnableJscCatalog: true }));

    expect(result.jsCatalog).not.toBeNull();
  });

  it('prepares normalized synthetic elements once without altering the secondary catalog or warming later swaps', async () => {
    const manager = ServiceLocator.getCatalogManager();
    const original = manager.satCruncherThread;
    const worker = new SatCruncherThreadManager([]);
    const prepare = vi.spyOn(worker, 'prepareTles');
    const synthetic = {
      TLE1: '1      V 12104    25007.20347222 +.00000000 +00000+0 +00000-0 0 99990',
      TLE2: '2       064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010',
    };
    const rows = [synthetic, { ...synthetic, TLE1: synthetic.TLE1.replace('     V', '25544U') }];
    const settings = makeSettings({ isEnableJscCatalog: true, isMobileModeEnabled: true });

    vi.spyOn(CL, 'getJscCatalog_').mockResolvedValue(rows);
    try {
      manager.satCruncherThread = worker;
      expect(await CL.getAdditionalCatalogs_(settings).jsCatalog).toBe(rows);
      expect(prepare).toHaveBeenCalledWith(
        ['1 00000V 12104    25007.20347222 +.00000000 +00000+0 +00000-0 0 49990'],
        ['2 00000 064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010']
      );
      expect(synthetic.TLE1).toMatch(/^1 {6}V/u);
      worker.sendCatalogData('[]', 0);
      expect(await CL.getAdditionalCatalogs_(settings).jsCatalog).toBe(rows);
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      manager.satCruncherThread = original;
    }
  });

  it('returns externalCatalog when external TLEs are configured', () => {
    const result = CL.getAdditionalCatalogs_(makeSettings({ dataSources: { externalTLEs: 'https://x/tle' } }));

    expect(result.externalCatalog).not.toBeNull();
  });
});

describe('CatalogLoader fetch-based getters', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('getAsciiCatalog_ parses a two-line TLE text file', async () => {
    const tle1 = '1 25544U 98067A   21203.40407588  .00003453  00000-0  71172-4 0  9991';
    const tle2 = '2 25544  51.6423 168.5744 0001475 184.3976 313.3642 15.48839820294053';

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(okResponse([], `${tle1}\n${tle2}`)))
    );

    const out = await CL.getAsciiCatalog_(makeSettings());

    expect(out.length).toBeGreaterThan(0);
    expect(out[0].SCC).toBe('25544');
  });

  it('getExternalCatalog_ reverts to internal TLEs when the fetch is not ok', async () => {
    const settings = makeSettings({ dataSources: { externalTLEs: 'https://x/tle' } });

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false }))
    );

    const out = await CL.getExternalCatalog_(settings);

    expect(out).toEqual([]);
    expect(settings.dataSources.externalTLEs).toBe('');
  });

  it('getExternalCatalog_ parses a 3LE external file', async () => {
    const name = 'ISS (ZARYA)';
    const tle1 = '1 25544U 98067A   21203.40407588  .00003453  00000-0  71172-4 0  9991';
    const tle2 = '2 25544  51.6423 168.5744 0001475 184.3976 313.3642 15.48839820294053';

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(okResponse([], `${name}\n${tle1}\n${tle2}`)))
    );

    const out = await CL.getExternalCatalog_(makeSettings({ dataSources: { externalTLEs: 'https://x/tle' } }));

    expect(Array.isArray(out)).toBe(true);
  });
});
