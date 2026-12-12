/* eslint-disable max-lines-per-function */

import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { MassRaidPre, missileManager } from '@app/plugins/missile/missile-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const fetchJsonMock = vi.hoisted(() => vi.fn());

vi.mock('@app/app/data/fetch-json', () => ({ fetchJson: fetchJsonMock }));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api/catalog' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api/catalog', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/app/data/fetch-json'), { fetchJson: 'fetchJson' }]]);
});

const SLOTS = 20;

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

const launch = (slot: number, length = 17, diameter = 3.1) =>
  missileManager.createMissile(40, -100, 55, 40, 1, slot, 1_700_000_000_000, 'Test -> Target', length, diameter, 0.042, 12000, 'US', 0);

describe('missileManager.createMissile guards', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    seedSlots();
    missileManager.missilesInUse = 0;
    missileManager.missileArray = [];
    missileManager.lastMissileError = '';
    missileManager.lastMissileErrorType = ToastMsgType.normal;
    ServiceLocator.getCatalogManager().satCruncherThread = { sendNewMissile: vi.fn() } as never;
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockImplementation(((id: number) => ServiceLocator.getCatalogManager().objectCache[id]) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses a launch when every reserved missile slot is in use', () => {
    missileManager.missilesInUse = SLOTS;

    const rc = launch(0);

    expect(rc).toBe(0);
    expect(missileManager.lastMissileErrorType).toBe(ToastMsgType.critical);
    expect(missileManager.lastMissileError).toBe(t7e('plugins.MissileSimulatorPlugin.errorMsgs.maxMissiles'));
    expect(missileManager.missilesInUse).toBe(SLOTS);
    expect(ServiceLocator.getCatalogManager().objectCache[0].active).toBe(false);
  });

  it('falls back to a 17 m by 3.1 m body when length and diameter are zero', () => {
    expect(launch(0, 17, 3.1)).toBe(1);
    expect(launch(1, 0, 0)).toBe(1);

    const [explicit, fallback] = [0, 1].map((i) => ServiceLocator.getCatalogManager().objectCache[i] as MissileObject);

    expect(fallback.active).toBe(true);
    expect(fallback.latList).toEqual(explicit.latList);
    expect(fallback.lonList).toEqual(explicit.lonList);
    expect(fallback.altList).toEqual(explicit.altList);
  });

  it('after a mass raid is loaded, a launch clears the raid and writes into the first reserved slot', async () => {
    fetchJsonMock.mockResolvedValue([]);
    const catalog = ServiceLocator.getCatalogManager();

    settingsManager.maxMissiles = 5;

    await MassRaidPre(1_700_000_000_000, 'x.json');
    missileManager.missilesInUse = 4;

    // the caller-supplied slot (0) is ignored: the raid reservation starts at missileSats - maxMissiles
    const rc = launch(0);

    expect(rc).toBe(1);
    expect(catalog.objectCache[SLOTS - 5].active).toBe(true);
    expect(catalog.objectCache[0].active).toBe(false);
    expect(missileManager.lastMissileError).toBe(t7e('plugins.MissileSimulatorPlugin.msgs.missileCreated').replace('{n}', String(SLOTS - 5)));
  });
});
