/* eslint-disable max-lines-per-function */

import { ScenarioWindow } from '@app/app/data/scenario-window';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { MassRaidPre, missileManager } from '@app/plugins/missile/missile-manager';
import { SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const fetchJsonMock = vi.hoisted(() => vi.fn());

vi.mock('@app/app/data/fetch-json', () => ({ fetchJson: fetchJsonMock }));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api/catalog' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api/catalog', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/app/data/fetch-json'), { fetchJson: 'fetchJson' }]]);
});

const SLOTS = 40;
const START = 1_700_000_000_000;

const seedSlots = () => {
  const catalog = ServiceLocator.getCatalogManager();
  const slots: MissileObject[] = [];

  for (let i = 0; i < SLOTS; i++) {
    slots.push(new MissileObject({ id: i, desc: '', active: false, latList: [], lonList: [], altList: [], timeList: [], startTime: 0, maxAlt: 0, country: '', launchVehicle: '' }));
  }
  catalog.objectCache = slots;
  catalog.missileSats = SLOTS;
  settingsManager.maxMissiles = SLOTS;
};

const track = (n: number, lat0: number, lon0: number, lat1: number, lon1: number) => {
  const latList: number[] = [];
  const lonList: number[] = [];
  const altList: number[] = [];

  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);

    latList.push(lat0 + (lat1 - lat0) * f);
    lonList.push(lon0 + (lon1 - lon0) * f);
    altList.push(Math.sin(Math.PI * f) * 1000);
  }

  return { latList, lonList, altList };
};

const raw = (desc: string, extra: Record<string, unknown> = {}) => ({
  ON: `ON-${desc}`,
  C: 'CC',
  desc,
  active: true,
  type: SpaceObjectType.BALLISTIC_MISSILE,
  startTime: 0,
  name: '',
  country: '',
  ...track(60, 10, 10, 40, 60),
  ...extra,
});

describe('MassRaidPre', () => {
  const updateScenario = vi.fn();
  const doSearch = vi.fn();
  const sendNewMissile = vi.fn();

  beforeEach(() => {
    setupStandardEnvironment();
    seedSlots();
    fetchJsonMock.mockReset();
    updateScenario.mockReset();
    doSearch.mockReset();
    sendNewMissile.mockReset();
    ScenarioWindow.reset();
    ScenarioWindow.getInstance().attach({ name: 'x', description: '', startTime: null, endTime: null });
    vi.spyOn(ScenarioWindow.getInstance(), 'update').mockImplementation(updateScenario);
    vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(doSearch);
    ServiceLocator.getCatalogManager().satCruncherThread = { sendNewMissile } as never;
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockImplementation(((id: number) => ServiceLocator.getCatalogManager().objectCache[id]) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches the sim file under the install directory and builds one MissileObject per named RV', async () => {
    settingsManager.installDirectory = '/app/';
    fetchJsonMock.mockResolvedValue([
      raw('Russia ICBM -> Washington', {
        rvTargets: [
          { lat: 38, lon: 55, name: 'Alpha' },
          { lat: 41, lon: 58, name: 'Bravo' },
        ],
      }),
    ]);

    await MassRaidPre(START, 'simulation/raid.json');

    expect(fetchJsonMock).toHaveBeenCalledWith('/app/simulation/raid.json');
    expect(missileManager.missilesInUse).toBe(2);
    expect(missileManager.missileArray).toHaveLength(2);
    const [bus, child] = missileManager.missileArray;

    expect(bus.desc).toBe('Russia ICBM -> Alpha');
    expect(child.desc).toBe('Russia ICBM -> Bravo');
    expect(bus.name).toBe('RV_0');
    expect(child.name).toBe('RV_1');
    expect(bus.startTime).toBe(START);
    expect(bus.country).toBe('CC');
    expect(bus.hideUntilSeparation).toBe(false);
    expect(child.hideUntilSeparation).toBe(true);
    expect(bus.warheadCount).toBe(2);
    expect(ServiceLocator.getCatalogManager().objectCache[1]).toBe(child);
    // clearMissiles() first sends one inactive reset per slot; the raid then sends one active entry per RV.
    const sent = sendNewMissile.mock.calls.map((c) => c[0]).filter((m) => m.active);

    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ id: 1, active: true, startTime: START });
    expect(doSearch).toHaveBeenCalledWith('RV_');
  });

  it('keeps absolute and rooted sim paths untouched', async () => {
    fetchJsonMock.mockResolvedValue([]);

    await MassRaidPre(START, 'https://example.test/raid.json');
    await MassRaidPre(START, '/abs/raid.json');

    expect(fetchJsonMock.mock.calls.map((c) => c[0])).toEqual(['https://example.test/raid.json', '/abs/raid.json']);
  });

  it('labels legacy footprint RVs with an (RV n/N) suffix and leaves single-warhead desc alone', async () => {
    fetchJsonMock.mockResolvedValue([raw('Russia ICBM -> Moscow (SS-18)'), raw('China ICBM -> Denver')]);

    await MassRaidPre(START, 'x.json');

    const descs = missileManager.missileArray.map((m) => m.desc);

    expect(descs.slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, w) => `Russia ICBM -> Moscow (SS-18) (RV ${w + 1}/10)`));
    expect(descs[10]).toBe('China ICBM -> Denver');
    expect(missileManager.missilesInUse).toBe(11);
  });

  it('clamps the RVs to the reservation slots left', async () => {
    settingsManager.maxMissiles = 4;
    fetchJsonMock.mockResolvedValue([raw('Russia ICBM -> Moscow (SS-18)'), raw('China ICBM -> Denver')]);

    await MassRaidPre(START, 'x.json');

    expect(missileManager.missilesInUse).toBe(4);
    expect(missileManager.missileArray.every((m) => m.desc.startsWith('Russia ICBM'))).toBe(true);
    expect(ServiceLocator.getCatalogManager().objectCache[SLOTS - 4]).toBe(missileManager.missileArray[0]);
  });

  it('re-flies submarine buses from a hull while keeping the baked target, and skips short tracks', async () => {
    const sub = raw('Ohio Sub (Trident) -> Moscow');
    const short = raw('Ohio Sub (Trident) -> Moscow', { latList: [1], lonList: [2], altList: [3] });
    const land = raw('Russia ICBM -> Moscow');
    const origFirstLat = sub.latList[0];
    const origLastLat = sub.latList[sub.latList.length - 1];
    const origLastLon = sub.lonList[sub.lonList.length - 1];
    const landFirstLat = land.latList[0];

    fetchJsonMock.mockResolvedValue([sub, short, land]);

    await MassRaidPre(START, 'x.json');

    const [subObj, shortObj, landObj] = missileManager.missileArray;

    expect(subObj.latList[0]).not.toBeCloseTo(origFirstLat, 3);
    expect(subObj.latList[subObj.latList.length - 1]).toBeCloseTo(origLastLat, 1);
    expect(subObj.lonList[subObj.lonList.length - 1]).toBeCloseTo(origLastLon, 1);
    expect(shortObj.altList).toEqual([3]);
    expect(landObj.latList[0]).toBeCloseTo(landFirstLat, 6);
  });

  it('bounds the scenario to the earliest launch and latest impact of the active missiles', async () => {
    fetchJsonMock.mockResolvedValue([raw('A -> B'), raw('C -> D', track(30, 0, 0, 5, 5))]);

    await MassRaidPre(START, 'x.json');

    // 1 s per trajectory point: the 60-point bus ends 59 s after launch.
    const last = updateScenario.mock.calls[updateScenario.mock.calls.length - 1][0];

    expect(last.startTime).toEqual(new Date(START));
    expect(last.endTime).toEqual(new Date(START + 59 * 1000));
  });

  it('does not bound the scenario when no missile is active', async () => {
    fetchJsonMock.mockResolvedValue([raw('A -> B', { active: false })]);

    await MassRaidPre(START, 'x.json');

    // the only updateScenario call is the clearMissiles() reset at the start
    expect(updateScenario.mock.calls.every((c) => c[0].startTime === null)).toBe(true);
  });
});
