import { errorManagerInstance, getCatalog, getEl, LogLevel, OfflineIconBehavior } from '@keeptrack/plugin-api';
import { setTestSettings, setupStandardEnvironment, standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';
import { formatListAge, MOST_TRACKED_RETRY_MS, MOST_TRACKED_TIMEOUT_MS, MostTracked } from '../most-tracked';
import { MOST_TRACKED_MAX_ROWS, parseMostTrackedList, parseMostTrackedResponse, relativePopularity } from '../most-tracked-data';

const selection = vi.hoisted(() => ({ select: vi.fn<(id: number) => void>() }));

// Row selection goes through the public `SatSelection` view; this mock lets a test check which catalog index a click selects.
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@keeptrack/plugin-api')>();

  return {
    ...original,
    SatSelection: {
      getInstance: () => Object.create(original.SatSelection.getInstance(), { select: { value: selection.select } }),
    },
  };
});

/** Replaces row selection with a spy, so a test can check which catalog index a click selects. */
const mockSelection = ({ selectSat }: { selectSat: (id: number) => void }): void => {
  selection.select.mockImplementation(selectSat);
};

// The standard test catalog holds a single object, NORAD 00005 at index 0.
const KNOWN_NORAD = '00005';
const MISSING_NORAD = '99999';

// Same shape as GET https://api.keeptrack.space/v4/stats/most-tracked (#1463).
const payload = {
  generated_at: '2026-11-14T12:00:00Z',
  window_hours: 24,
  top: [
    { rank: 1, norad_cat_id: KNOWN_NORAD, count: 9, users: 3 },
    { rank: 2, norad_cat_id: MISSING_NORAD, count: 4, users: 2 },
  ],
  trending: [{ rank: 1, norad_cat_id: KNOWN_NORAD, count: 3, users: 1 }],
};

const okResponse = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) }) as unknown as Response;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const internals = (plugin: MostTracked) => plugin as any;

describe('MostTracked_class', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  standardPluginSuite(MostTracked, 'MostTracked');
  standardPluginMenuButtonTests(MostTracked, 'MostTracked');
});

describe('MostTracked_capabilities', () => {
  let plugin: MostTracked;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new MostTracked();
  });

  it('has a bottom icon, a side menu and help', () => {
    expect(plugin.getBottomIconConfig().elementName).toBe('most-tracked-bottom-icon');
    expect(plugin.getHelpConfig().title).toBeTruthy();
    expect(plugin.getSideMenuConfig().elementName).toBe('most-tracked-menu');
  });

  it('builds both tabs and the refresh button in the side menu', () => {
    const menuHtml = plugin.getSideMenuConfig().html;

    expect(menuHtml).toContain('most-tracked-top-tab');
    expect(menuHtml).toContain('most-tracked-trending-tab');
    expect(menuHtml).toContain('most-tracked-refresh-btn');
  });

  it('uses the base plugin offline handling', () => {
    expect(plugin.requiresInternet).toBe(true);
  });
});

describe('MostTracked data parsing', () => {
  it('parses a valid payload', () => {
    const data = parseMostTrackedResponse(payload);

    expect(data?.windowHours).toBe(24);
    expect(data?.generatedAt?.toISOString()).toBe('2026-11-14T12:00:00.000Z');
    expect(data?.top.map((e) => e.norad)).toEqual([KNOWN_NORAD, MISSING_NORAD]);
    expect(data?.trending).toHaveLength(1);
  });

  it('rejects payloads without either list', () => {
    expect(parseMostTrackedResponse(null)).toBeNull();
    expect(parseMostTrackedResponse([])).toBeNull();
    expect(parseMostTrackedResponse({ foo: 1 })).toBeNull();
  });

  it('accepts a payload with only one list', () => {
    const data = parseMostTrackedResponse({ top: [{ norad_cat_id: '25544', count: 3 }] });

    // users is optional: missing means null, not 0.
    expect(data?.top).toEqual([{ rank: 1, norad: '25544', count: 3, users: null }]);
    expect(data?.trending).toEqual([]);
    expect(data?.generatedAt).toBeNull();
    expect(data?.windowHours).toBeNull();
  });

  it('ignores an unparseable generated_at and a non-positive window_hours', () => {
    const data = parseMostTrackedResponse({ ...payload, generated_at: 'not a date', window_hours: 0 });

    expect(data?.generatedAt).toBeNull();
    expect(data?.windowHours).toBeNull();
  });

  it('drops bad rows, keeps the best rank of duplicates and renumbers', () => {
    const list = parseMostTrackedList([
      { rank: 3, norad_cat_id: '1', count: 5 },
      { rank: 1, norad_cat_id: '', count: 9 },
      { rank: 2, norad_cat_id: '2', count: -1 },
      { rank: 4, norad_cat_id: '1', count: 7 },
      { rank: 5, norad_cat_id: '3', count: Number.NaN },
      'junk',
      { rank: 6, norad_cat_id: '4', count: 2 },
    ]);

    expect(list).toEqual([
      { rank: 1, norad: '1', count: 5, users: null },
      { rank: 2, norad: '4', count: 2, users: null },
    ]);
  });

  it('keeps NORAD ids as strings, including 6-digit ids', () => {
    expect(parseMostTrackedList([{ rank: 1, norad_cat_id: '100855', count: 2 }])[0].norad).toBe('100855');
  });

  it('shares a rank only when count and users both tie', () => {
    // Shape and values from the live endpoint (2026-11-14 22:03Z): ranked by count, then users, then NORAD.
    const list = parseMostTrackedList([
      { rank: 1, norad_cat_id: '25544', count: 9, users: 3 },
      { rank: 2, norad_cat_id: '57770', count: 4, users: 2 },
      { rank: 3, norad_cat_id: '7213', count: 4, users: 2 },
      { rank: 4, norad_cat_id: '100855', count: 3, users: 2 },
      { rank: 5, norad_cat_id: '125', count: 3, users: 1 },
      { rank: 6, norad_cat_id: '1293', count: 3, users: 1 },
    ]);

    expect(list.map((e) => e.rank)).toEqual([1, 2, 2, 4, 5, 5]);
  });

  it('parses users and ignores invalid values', () => {
    const list = parseMostTrackedList([
      { rank: 1, norad_cat_id: '1', count: 9, users: 3 },
      { rank: 2, norad_cat_id: '2', count: 4, users: -1 },
      { rank: 3, norad_cat_id: '3', count: 4, users: 1.5 },
    ]);

    expect(list.map((e) => e.users)).toEqual([3, null, null]);
  });

  it('falls back to array order when rank is missing', () => {
    expect(
      parseMostTrackedList([
        { norad_cat_id: 'B', count: 1 },
        { norad_cat_id: 'A', count: 2 },
      ]).map((e) => e.norad)
    ).toEqual(['B', 'A']);
  });

  it('caps each list at the maximum row count', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ rank: i + 1, norad_cat_id: String(i + 1), count: 40 - i }));

    expect(parseMostTrackedList(rows)).toHaveLength(MOST_TRACKED_MAX_ROWS);
  });

  it('formats the list age relative to now', () => {
    const now = Date.parse('2026-11-14T12:00:00Z');

    expect(formatListAge(new Date(now - 5 * 60_000), now, 'en')).toBe('5 minutes ago');
    expect(formatListAge(new Date(now - 2 * 3_600_000), now, 'en')).toBe('2 hours ago');
    expect(formatListAge(new Date(now - 10_000), now, 'en')).toBe('this minute');
    // A server clock slightly ahead never yields "in 1 minute".
    expect(formatListAge(new Date(now + 30_000), now, 'en')).toBe('this minute');
  });

  it('computes relative popularity as a whole percent', () => {
    expect(relativePopularity(50, 100)).toBe(50);
    expect(relativePopularity(100, 100)).toBe(100);
    expect(relativePopularity(1, 1000)).toBe(1);
    expect(relativePopularity(0, 100)).toBe(0);
    expect(relativePopularity(5, 0)).toBe(0);
  });
});

describe('MostTracked fetching and rendering', () => {
  let plugin: MostTracked;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new MostTracked();
    websiteInit(plugin);
    // The app indexes catalog numbers in canonical form (no leading zeros); the shared fixture still uses '00005'.
    Object.assign(getCatalog().sccIndex, { 5: 0 });
    setTestSettings({ isEmbedMode: false, offlineMode: false });
    fetchMock = vi.fn().mockResolvedValue(okResponse(payload));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders both lists and a ready status after a fetch', async () => {
    await internals(plugin).fetchData_();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getEl('most-tracked-top-list')?.querySelectorAll('.most-tracked-row')).toHaveLength(2);
    expect(getEl('most-tracked-trending-list')?.querySelectorAll('.most-tracked-row')).toHaveLength(1);
    expect(getEl('most-tracked-status')?.dataset.status).toBe('ready');
    expect(getEl('most-tracked-top-empty')?.hidden).toBe(true);
  });

  it('puts selections and people in the count tooltip and accessible label', async () => {
    await internals(plugin).fetchData_();

    const count = getEl('most-tracked-top-list')?.querySelector('button.most-tracked-row:not(:disabled) .most-tracked-count');

    expect(count?.textContent).toBe('9');
    expect(count?.getAttribute('kt-tooltip')).toContain('9');
    expect(count?.getAttribute('kt-tooltip')).toContain('3');
    expect(count?.getAttribute('aria-label')).toBe(count?.getAttribute('kt-tooltip'));
  });

  it('names attached station modules instead of showing a second host row (#459)', async () => {
    // 49044 (Nauka) is merged into the ISS (25544); map the ISS to the test object.
    Object.assign(getCatalog().sccIndex, { 5: 0, 25544: 0 });
    fetchMock.mockResolvedValue(okResponse({ top: [{ rank: 1, norad_cat_id: '49044', count: 4, users: 2 }], trending: [] }));
    const selectSat = vi.fn();

    await internals(plugin).fetchData_();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockSelection({ selectSat });

    const row = getEl('most-tracked-top-list')?.querySelector<HTMLButtonElement>('button.most-tracked-row');

    expect(row?.querySelector('.most-tracked-name')?.textContent).toBe('Nauka (ISS)');
    expect(row?.querySelector('.most-tracked-norad')?.textContent).toBe('NORAD 49044');
    expect(row?.querySelector('.most-tracked-label')?.getAttribute('aria-label')).toContain('Nauka');
    expect(row?.disabled).toBe(false);

    row?.click();
    expect(selectSat).toHaveBeenCalledWith(0);
  });

  it('greys out rows for objects that are not in the loaded catalog', async () => {
    await internals(plugin).fetchData_();

    const rows = getEl('most-tracked-top-list')?.querySelectorAll<HTMLButtonElement>('button.most-tracked-row') ?? [];

    expect(rows[0].disabled).toBe(false);
    expect(rows[1].disabled).toBe(true);
    expect(rows[1].closest('li')?.getAttribute('kt-tooltip')).toBeTruthy();
  });

  it('writes catalog text with textContent, never as HTML', async () => {
    // The public CatalogView is frozen, so rename the catalog objects for the render and restore them after.
    const renamed = getCatalog().objectCache.filter((obj) => obj !== null && typeof obj === 'object' && 'name' in obj) as { name: string }[];
    const names = renamed.map((obj) => obj.name);

    renamed.forEach((obj) => {
      obj.name = '<img src=x onerror=alert(1)>';
    });
    try {
      await internals(plugin).fetchData_();
    } finally {
      renamed.forEach((obj, i) => {
        obj.name = names[i];
      });
    }

    const list = getEl('most-tracked-top-list');

    expect(list?.querySelector('img')).toBeNull();
    expect(list?.querySelector('.most-tracked-name')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('selects the object when a row is clicked, and ignores missing rows', async () => {
    const selectSat = vi.fn();

    await internals(plugin).fetchData_();
    // Mock after rendering so the tooltip lookup during render gets the real registry.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockSelection({ selectSat });

    const rows = getEl('most-tracked-top-list')?.querySelectorAll<HTMLButtonElement>('button.most-tracked-row') ?? [];

    // A disabled button never fires click; dispatch directly to prove the handler also ignores it.
    rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selectSat).not.toHaveBeenCalled();

    rows[0].click();
    expect(selectSat).toHaveBeenCalledWith(0);
  });

  it('fetches the documented endpoint with a plain request (no API key header)', async () => {
    await internals(plugin).fetchData_();

    expect(fetchMock).toHaveBeenCalledWith('https://api.keeptrack.space/v4/stats/most-tracked', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    const init = fetchMock.mock.calls[0][1] as RequestInit;

    expect(init.headers).toBeUndefined();
  });

  it('gives up on a hung request and makes the menu unavailable', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );

    const pending = internals(plugin).fetchData_();

    await vi.advanceTimersByTimeAsync(MOST_TRACKED_TIMEOUT_MS);
    await pending;

    expect(plugin.isIconDisabled).toBe(true);
    expect((getEl('most-tracked-refresh-btn') as HTMLButtonElement).disabled).toBe(false);
    vi.useRealTimers();
  });

  it('keeps the icon disabled if something re-enables it inside the retry window', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: () => Promise.resolve({}) });
    await internals(plugin).fetchData_();

    // e.g. the base plugin's connectivity handler after the network comes back
    plugin.setBottomIconToEnabled();
    plugin.isMenuButtonActive = true;
    plugin.onBottomIconClick();

    expect(plugin.isIconDisabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('makes the menu unavailable without a toast on 503, then recovers', async () => {
    vi.useFakeTimers();
    // The UI service is a frozen object (it cannot be spied); in tests the host's toast logs 'Toast:' to console.warn.
    const toastLog = vi.spyOn(console, 'warn');
    const toasts = () => toastLog.mock.calls.filter((c) => c[0] === 'Toast:');

    fetchMock.mockResolvedValue({ ok: false, status: 503, json: () => Promise.resolve({ error: 'Usage data unavailable' }) });
    await internals(plugin).fetchData_();

    expect(plugin.isIconDisabled).toBe(true);
    expect(plugin.getDisabledReason()).toBeTruthy();
    expect(toasts()).toEqual([]);

    // While unavailable, opening again does not hammer the endpoint.
    await internals(plugin).fetchData_();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(MOST_TRACKED_RETRY_MS);
    expect(plugin.isIconDisabled).toBe(false);
    expect(plugin.getDisabledReason()).toBeNull();
    vi.useRealTimers();
  });

  it('does not toast a failure even with LOG output on (the localhost default)', async () => {
    // The UI service is a frozen object (it cannot be spied); in tests the host's toast logs 'Toast:' to console.warn.
    const toastLog = vi.spyOn(console, 'warn');
    const toasts = () => toastLog.mock.calls.filter((c) => c[0] === 'Toast:');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    errorManagerInstance.setLogLevel(LogLevel.LOG);
    try {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      await internals(plugin).fetchData_();
    } finally {
      errorManagerInstance.setLogLevel(LogLevel.WARN);
    }

    expect(plugin.isIconDisabled).toBe(true);
    expect(toasts()).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('MostTracked'));
  });

  it('re-enables the icon at retry expiry while offline under HIDE, so it works after reconnecting', async () => {
    vi.useFakeTimers();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    setTestSettings({ offlineIconBehavior: OfflineIconBehavior.HIDE });
    try {
      fetchMock.mockResolvedValue({ ok: false, status: 503, json: () => Promise.resolve({}) });
      await internals(plugin).fetchData_();
      expect(plugin.isIconDisabled).toBe(true);

      vi.advanceTimersByTime(MOST_TRACKED_RETRY_MS);
      expect(plugin.isIconDisabled).toBe(false);
    } finally {
      onLine.mockRestore();
      vi.useRealTimers();
    }
  });

  it('leaves the icon disabled at retry expiry while offline under DISABLE (the base plugin re-enables it)', async () => {
    vi.useFakeTimers();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    setTestSettings({ offlineIconBehavior: OfflineIconBehavior.DISABLE });
    try {
      fetchMock.mockResolvedValue({ ok: false, status: 503, json: () => Promise.resolve({}) });
      await internals(plugin).fetchData_();

      vi.advanceTimersByTime(MOST_TRACKED_RETRY_MS);
      expect(plugin.isIconDisabled).toBe(true);
    } finally {
      onLine.mockRestore();
      vi.useRealTimers();
    }
  });

  it('opts the count and missing-row tooltips into tap-to-toggle on touch-only screens', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query === '(hover: none)', media: query }) as MediaQueryList);
    const selectSat = vi.fn();

    await internals(plugin).fetchData_();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockSelection({ selectSat });

    const rows = getEl('most-tracked-top-list')?.querySelectorAll<HTMLButtonElement>('button.most-tracked-row') ?? [];
    const count = rows[0].querySelector<HTMLElement>('.most-tracked-count');

    expect(count?.hasAttribute('kt-tooltip-tap')).toBe(true);
    expect(rows[1].closest('li')?.hasAttribute('kt-tooltip-tap')).toBe(true);

    // Tapping the count opens its tooltip and does not select the object.
    count?.click();
    expect(selectSat).not.toHaveBeenCalled();
  });

  it('keeps hover-only tooltips on screens that can hover', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: false, media: query }) as MediaQueryList);
    await internals(plugin).fetchData_();

    const rows = getEl('most-tracked-top-list')?.querySelectorAll<HTMLButtonElement>('button.most-tracked-row') ?? [];

    expect(rows[0].querySelector('.most-tracked-count')?.hasAttribute('kt-tooltip-tap')).toBe(false);
    expect(rows[1].closest('li')?.hasAttribute('kt-tooltip-tap')).toBe(false);
  });

  it('treats an unreachable endpoint as unavailable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await internals(plugin).fetchData_();

    expect(plugin.isIconDisabled).toBe(true);
  });

  it('treats an unexpected payload as unavailable', async () => {
    fetchMock.mockResolvedValue(okResponse({ unexpected: true }));
    await internals(plugin).fetchData_();

    expect(plugin.isIconDisabled).toBe(true);
  });

  it('shows the empty state when a list comes back empty', async () => {
    fetchMock.mockResolvedValue(okResponse({ top: [], trending: [] }));
    await internals(plugin).fetchData_();

    expect(getEl('most-tracked-top-empty')?.hidden).toBe(false);
    expect(getEl('most-tracked-trending-empty')?.hidden).toBe(false);
  });

  it('does not fetch in embed mode', async () => {
    setTestSettings({ isEmbedMode: true });
    await internals(plugin).fetchData_();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('disables Refresh while a fetch is in flight', async () => {
    let resolveFetch: (value: Response) => void = () => undefined;

    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      })
    );

    const pending = internals(plugin).fetchData_();
    const refreshBtn = getEl('most-tracked-refresh-btn') as HTMLButtonElement;

    expect(refreshBtn.disabled).toBe(true);
    expect(refreshBtn.getAttribute('aria-busy')).toBe('true');

    resolveFetch(okResponse(payload));
    await pending;

    expect(refreshBtn.disabled).toBe(false);
  });

  it('shows the last lists immediately on reopen and refetches', async () => {
    await internals(plugin).fetchData_();
    getEl('most-tracked-top-list')?.replaceChildren();

    plugin.isMenuButtonActive = true;
    plugin.onBottomIconClick();

    expect(getEl('most-tracked-top-list')?.querySelectorAll('button.most-tracked-row')).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
