import { errorManagerInstance, getCapability, type KeepTrackPlugin, type PluginCapabilityMap } from '@keeptrack/plugin-api';
import { setTestSettings } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collisions } from '../collisions/collisions';
import { KtocNoticesPlugin } from '../ktoc-notices/ktoc-notices';
import { Reentries } from '../reentries/reentries';
import { TheSpaceDevLaunchCalendarPlugin } from '../thespacedev-launch-calendar/thespacedev-launch-calendar';

const answer = (body: unknown, status = 200) => vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })));

const launch = {
  name: 'Falcon 9 | Test',
  window_start: '2026-12-30T10:00:00Z',
  window_end: '2026-12-30T11:00:00Z',
  launch_service_provider: { name: 'SpaceX', country_code: 'USA' },
};
const notice = {
  notice_id: 'n1',
  norad_id: 25544,
  event_type: 'MANEUVER',
  event_num: 1,
  title: 'T',
  url: 'https://example.com',
  status: 'CONFIRMED',
  event_date_ms: 5,
  published_ms: 6,
  updated_ms: 7,
  reason: null,
};
const tip = { NORAD_CAT_ID: '57824', MSG_EPOCH: '2026-12-29 00:12:00', DECAY_EPOCH: '2027-01-02 00:37:00', WINDOW: '1380', ID: '68414', LAT: '42', LON: '333.9' };
const approach = { ID: 9, SAT1: 25544, SAT1_NAME: 'ISS', SAT2: 20580, SAT2_NAME: 'HST', TOCA: '2026-12-30T01:02:03.000Z', MIN_RNG: 0.5, MAX_PROB: 0.001, REL_SPEED: 10 };

type FeedKey = 'launchFeed' | 'noticeFeed' | 'reentryFeed' | 'closeApproachFeed';
const cases: [FeedKey, new () => KeepTrackPlugin, unknown, unknown, object][] = [
  ['launchFeed', TheSpaceDevLaunchCalendarPlugin, { results: [launch] }, { results: [] }, { name: 'Falcon 9 | Test', agency: 'SpaceX', windowStartMs: Date.UTC(2026, 11, 30, 10) }],
  ['noticeFeed', KtocNoticesPlugin, { count: 1, notices: [notice] }, { count: 0, notices: [] }, { id: 'n1', noradId: 25544, status: 'CONFIRMED', eventMs: 5 }],
  ['reentryFeed', Reentries, [tip], [], { id: '68414', noradId: 57824, decayMs: Date.UTC(2027, 0, 2, 0, 37), windowMinutes: 1380 }],
  [
    'closeApproachFeed',
    Collisions,
    [approach],
    [],
    { id: '9', first: { noradId: 25544, name: 'ISS' }, timeMs: Date.UTC(2026, 11, 30, 1, 2, 3), missDistanceKm: 0.5, maxProbability: 0.001 },
  ],
];

describe.each(cases)('%s', (key, Plugin, good, empty, expected) => {
  const feed = () => getCapability(key) as PluginCapabilityMap[FeedKey];
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setTestSettings({ offlineMode: false });
    setupStandardEnvironment([Plugin as never]);
    document.body.insertAdjacentHTML('beforeend', '<table id="Collisions-table"></table><table id="reentries-tip-table"></table>');
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('gives the items after one shared request', async () => {
    const fetchMock = answer(good);

    vi.stubGlobal('fetch', fetchMock);
    expect(feed().state).toBe('not-loaded');
    await Promise.all([feed().load(), feed().load()]);

    expect(feed().state).toBe('ready');
    expect(feed().getItems()).toHaveLength(1);
    expect(feed().getItems()[0]).toMatchObject(expected);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    // Reentries then asks for the mass and size of each object, which is another list
    expect(new Set(fetchMock.mock.calls.map((c) => String((c as unknown[])[0]))).size).toBe(fetchMock.mock.calls.length);
  });

  it('gives items that no reader can change, at any depth', async () => {
    const allFrozen = (value: unknown): boolean => typeof value !== 'object' || value === null || (Object.isFrozen(value) && Object.values(value).every(allFrozen));

    vi.stubGlobal('fetch', answer(good));
    await feed().load();

    expect(feed().getItems()).toHaveLength(1);
    expect(allFrozen(feed().getItems())).toBe(true);
  });

  it('is ready with no items when there are none, and shows no message', async () => {
    vi.stubGlobal('fetch', answer(empty));

    await expect(feed().load()).resolves.toBe('ready');
    expect(feed().getItems()).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['the server fails', () => answer({}, 500)],
    ['the answer has another form', () => answer({ error: 'x' })],
    ['there is no network', () => vi.fn(() => Promise.reject(new Error('offline')))],
  ])('is failed, without a message, when %s', async (_name, mock) => {
    vi.stubGlobal('fetch', mock());

    await expect(feed().load()).resolves.toBe('failed');
    expect(feed().lastLoadedAt).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});
