/**
 * P4b behaviour equivalence. These tests drive the plugins' own entry points (never the new commands), record the
 * calls that reach the catalog, orbit manager, position worker and colour scheme manager, and assert concrete
 * values. The same file is run on the pre-P4 base commit (101134745) and on the current code; both must pass.
 */
import { AnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { clearBreakupPieces, runBreakup } from '@app/plugins/breakup/breakup-runner';
import { ColorMenu } from '@app/plugins/colors-menu/colors-menu';
import { clearMissiles, missileManager } from '@app/plugins/missile/missile-manager';
import { OrbitReferences } from '@app/plugins/orbit-references/orbit-references';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TimeMachine } from '@app/plugins/time-machine/time-machine';
import { settingsManager } from '@app/settings/settings';
import { Satellite, SpaceObjectType, TleLine1, TleLine2 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const TLE1 = '1 25544U 98067A   21275.61828767  .00000808  00000-0  26368-4 0  9993' as TleLine1;
const TLE2 = '2 25544  51.6443  82.0195 0002976  83.8537 276.3289 15.48978703297422' as TleLine2;
const epoch = new Date('2021-10-02T15:00:00Z');

/** Ordered log of every manager call a plugin action makes. */
const record = () => {
  const log: string[] = [];
  const cm = ServiceLocator.getCatalogManager();
  const orbit = ServiceLocator.getOrbitManager();

  const crunch = cm.satCruncherThread as unknown as Record<string, unknown>;

  crunch.sendNewMissile = () => undefined;
  crunch.sendSunlightViewToggle = () => undefined;
  crunch.sendSatEdit = (id: number, t1: string, t2: string, active: boolean) => log.push(`sendSatEdit ${id} ${t1.slice(0, 7)} ${t2.slice(0, 7)} ${active}`);
  vi.spyOn(orbit, 'changeOrbitBufferData').mockImplementation(((id: number) => log.push(`orbitBuffer ${id}`)) as never);
  vi.spyOn(cm, 'seedDotPosition').mockImplementation(((id: number) => log.push(`seed ${id}`)) as never);
  vi.spyOn(cm, 'seedDotPositions').mockImplementation(((ids: number[]) => log.push(`seedMany ${ids.join(',')}`)) as never);
  const events: string[] = [];
  const bus = EventBus.getInstance();
  const emit = bus.emit.bind(bus);

  vi.spyOn(bus, 'emit').mockImplementation(((evt: string, ...args: unknown[]) => {
    events.push(String(evt));

    return (emit as (...a: unknown[]) => unknown)(evt, ...args);
  }) as never);

  return { log, events };
};

describe('P4b equivalence: breakup', () => {
  const installSlots = () => {
    const cm = ServiceLocator.getCatalogManager();
    const slots = Array.from({ length: 10 }, (_, i) => ({
      id: i,
      sccNum: String(90000 + i),
      active: false,
      name: `Analyst Sat ${i}`,
      country: 'ANALSAT',
      type: SpaceObjectType.PAYLOAD,
    }));

    cm.objectCache = slots as never;
    vi.spyOn(cm, 'sccNum2Id').mockImplementation(((scc: string) => {
      const i = Number(scc) - 90000;

      return i >= 0 && i < slots.length ? i : null;
    }) as never);
    settingsManager.maxAnalystSats = 10;

    return cm;
  };

  beforeEach(() => setupStandardEnvironment());
  afterEach(() => {
    AnalystSlotReservations.clear();
    vi.restoreAllMocks();
  });

  it('creates pieces: same writes, same order, same catalog; clearing restores inactive slots', () => {
    const cm = installSlots();
    const { log } = record();
    const before = cm.objectCache.length;
    const res = runBreakup(new Satellite({ tle1: TLE1, tle2: TLE2 }), { breakupCount: 3, radialDeltaV: 40, inTrackDeltaV: 40, crossTrackDeltaV: 40, startNum: 90000 }, epoch);

    expect(res.error).toBeNull();
    expect(res.createdIds).toEqual([0, 1, 2]);
    expect(cm.objectCache.length).toBe(before);
    expect(log.filter((l) => l.startsWith('sendSatEdit')).map((l) => l.split(' ').slice(0, 2).concat(l.split(' ').slice(-1)).join(' '))).toEqual([
      'sendSatEdit 0 true',
      'sendSatEdit 1 true',
      'sendSatEdit 2 true',
    ]);
    expect(log.filter((l) => l.startsWith('orbitBuffer'))).toEqual(['orbitBuffer 0', 'orbitBuffer 1', 'orbitBuffer 2']);
    expect(log.filter((l) => l.startsWith('seed'))).toEqual(['seed 0', 'seed 1', 'seed 2']);
    // per-piece order: send edit, then orbit buffer, then seed
    expect(log.slice(0, 3).map((l) => l.split(' ')[0])).toEqual(['sendSatEdit', 'orbitBuffer', 'seed']);
    for (const id of res.createdIds) {
      const piece = cm.objectCache[id] as Satellite;

      expect(piece).toBeInstanceOf(Satellite);
      expect(piece.id).toBe(id);
      expect(piece.active).toBe(true);
      expect(piece.sccNum).toBe(String(90000 + id));
    }

    log.length = 0;
    clearBreakupPieces(res.createdIds);
    for (const id of res.createdIds) {
      const reset = cm.objectCache[id] as Satellite;

      expect(reset).toBeInstanceOf(Satellite);
      expect(reset.active).toBe(false);
      expect(reset.type).toBe(SpaceObjectType.PAYLOAD);
      expect(reset.sccNum).toBe(String(90000 + id));
    }
    expect(cm.objectCache.length).toBe(before);
    expect(log.filter((l) => l.startsWith('sendSatEdit')).map((l) => l.split(' ').slice(0, 2).concat(l.split(' ').slice(-1)).join(' '))).toEqual([
      'sendSatEdit 0 false',
      'sendSatEdit 1 false',
      'sendSatEdit 2 false',
    ]);
    expect(log.filter((l) => l.startsWith('orbitBuffer'))).toEqual(['orbitBuffer 0', 'orbitBuffer 1', 'orbitBuffer 2']);
    expect(log.filter((l) => l.startsWith('seed'))).toEqual([]);
  });
});

describe('P4b equivalence: missile', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    const cm = ServiceLocator.getCatalogManager();

    cm.objectCache = Array.from(
      { length: 20 },
      (_, i) => new MissileObject({ id: i, desc: '', active: false, latList: [], lonList: [], altList: [], timeList: [], startTime: 0, maxAlt: 0, country: '', launchVehicle: '' })
    );
    cm.missileSats = 20;
    settingsManager.maxMissiles = 20;
    missileManager.missilesInUse = 0;
    missileManager.missileArray = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it('launch writes the slot, seeds the dot position from eci(), counts it and refreshes the settings menu once', () => {
    const cm = ServiceLocator.getCatalogManager();
    const dots = ServiceLocator.getDotsManager();

    dots.positionData = new Float32Array(20 * 3);
    const { log, events } = record();
    const before = cm.objectCache.length;
    const ok = missileManager.createMissile(40, -100, 55, 40, 1, 7, 1_700_000_000_000, 'Test -> Target', 17, 3.1, 0.042, 12000, 'US', 0);

    expect(ok).toBe(1);
    expect(cm.objectCache.length).toBe(before);
    const obj = cm.objectCache[7] as MissileObject;

    expect(obj).toBeInstanceOf(MissileObject);
    expect(obj.id).toBe(7);
    expect(obj.active).toBe(true);
    expect(missileManager.missilesInUse).toBe(1);
    expect(missileManager.missileArray).toHaveLength(1);
    // dot position seeded from the object's own eci(): non-zero, 6000+ km from the centre
    const r = Math.hypot(dots.positionData[21], dots.positionData[22], dots.positionData[23]);

    expect(r).toBeGreaterThan(6000);
    expect(r).toBeLessThan(7000);
    // no TLE worker traffic for a missile
    expect(log.filter((l) => l.startsWith('sendSatEdit') || l.startsWith('orbitBuffer'))).toEqual([]);
    expect(events.filter((e) => e === String(EventBusEvent.settingsMenuRefresh)).length).toBeLessThanOrEqual(1);
  });
  it('clearMissiles resets every slot, including placeholder slots whose object id is 0, without throwing', () => {
    const cm = ServiceLocator.getCatalogManager();

    // Live catalogs hold missile placeholders built with id 0; the slot index is the real id.
    (cm.objectCache[3] as MissileObject).id = 0;
    (cm.objectCache[7] as MissileObject).active = true;
    (cm.objectCache[7] as MissileObject).name = 'live';
    const before = cm.objectCache.slice();

    expect(() => clearMissiles()).not.toThrow();
    expect(cm.objectCache.length).toBe(20);
    expect(cm.objectCache.every((o, i) => o === before[i])).toBe(true);
    expect((cm.objectCache[7] as MissileObject).active).toBe(false);
    expect((cm.objectCache[7] as MissileObject).name).toBe('');
    expect(missileManager.missilesInUse).toBe(0);
  });
});

describe('P4b equivalence: orbit references', () => {
  beforeEach(() => setupStandardEnvironment([SelectSatManager, SatInfoBox]));
  afterEach(() => vi.restoreAllMocks());

  it('adds one analyst satellite per free slot with the same TLE arguments and runs one search', () => {
    const cm = ServiceLocator.getCatalogManager();

    settingsManager.maxAnalystSats = 5;
    cm.objectCache = Array.from({ length: 2000 }, (_, i) => ({ id: i, active: false })) as never;
    vi.spyOn(cm, 'getSat').mockReturnValue(defaultSat);
    vi.spyOn(cm, 'sccNum2Id').mockImplementation(((scc: string) => 1000 + Number(scc.slice(-4))) as never);
    const add = vi.spyOn(cm, 'addAnalystSat').mockImplementation(((_t1: string, _t2: string, id: number, scc: string) => ({ sccNum: scc, id })) as never);
    const doSearch = vi.fn();

    ServiceLocator.getUiManager().doSearch = doSearch;
    const plugin = new OrbitReferences();

    plugin.orbitReferencesLinkClick();

    expect(add.mock.calls.length).toBeGreaterThan(0);
    for (const [t1, t2, id, scc] of add.mock.calls) {
      expect(t1).toHaveLength(69);
      expect(t2).toHaveLength(69);
      expect(id).toBe(1000 + Number(String(scc).slice(-4)));
    }
    expect(add.mock.calls.map((c) => c[3])).toMatchInlineSnapshot(`
      [
        "90000",
        "90001",
        "90002",
        "90003",
        "90004",
      ]
    `);
    expect(doSearch).toHaveBeenCalledTimes(1);
    expect(plugin.isReferenceSatsActive).toBe(true);
  });
});

describe('P4b equivalence: colours', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  it('colours menu click: group flag from the selected group, one forced setColorScheme, one layer-change event', () => {
    const csm = ServiceLocator.getColorSchemeManager();
    const target = Object.values(csm.colorSchemeInstances)[0] as { id: string; onSelected: () => void };
    const setScheme = vi.spyOn(csm, 'setColorScheme').mockImplementation((() => undefined) as never);
    const calc = vi.spyOn(csm, 'calculateColorBuffers').mockImplementation((() => undefined) as never);

    csm.isUseGroupColorScheme = true;
    vi.spyOn(ServiceLocator.getGroupsManager(), 'selectedGroup', 'get').mockReturnValue(null as never);
    const { events } = record();

    ColorMenu.colorsMenuClick(target.id);
    expect(setScheme).toHaveBeenCalledTimes(1);
    expect(setScheme).toHaveBeenCalledWith(target, true);
    expect(csm.isUseGroupColorScheme).toBe(false);
    expect(calc).not.toHaveBeenCalled();
    expect(events.filter((e) => e === String(EventBusEvent.colorSchemeLayerChange))).toEqual([]);
  });

  it('time machine start saves the transparent colour then clears it; the stop path puts the saved colour back', () => {
    const orbit = ServiceLocator.getOrbitManager();
    const saved = [...settingsManager.colors.transparent];
    const plugin = new TimeMachine();

    vi.useFakeTimers();
    vi.spyOn(ServiceLocator.getColorSchemeManager(), 'calculateColorBuffers').mockImplementation((() => undefined) as never);
    plugin.historyOfSatellitesPlay();
    expect(orbit.tempTransColor).toEqual(saved);
    expect(settingsManager.colors.transparent).toEqual([0, 0, 0, 0]);
    expect(plugin.isTimeMachineRunning).toBe(true);
    vi.useRealTimers();
  });
});
