import { SatMath } from '@app/app/analysis/sat-math';
import { AnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { ServiceLocator } from '@app/engine/core/service-locator';
import * as core from '@app/plugins/breakup/breakup-core';
import { runBreakup } from '@app/plugins/breakup/breakup-runner';
import { settingsManager } from '@app/settings/settings';
import { Satellite, SpaceObjectType, TleLine1, TleLine2 } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const TLE1 = '1 25544U 98067A   21275.61828767  .00000808  00000-0  26368-4 0  9993' as TleLine1;
const TLE2 = '2 25544  51.6443  82.0195 0002976  83.8537 276.3289 15.48978703297422' as TleLine2;
const epoch = new Date('2021-10-02T15:00:00Z');
const params = (breakupCount: number) => ({ breakupCount, radialDeltaV: 40, inTrackDeltaV: 40, crossTrackDeltaV: 40, startNum: 90000 });

describe('breakup-runner injectFragment_ outcomes', () => {
  let sendSatEdit: ReturnType<typeof vi.fn>;
  let seed: ReturnType<typeof vi.fn>;
  let orbitBuffer: ReturnType<typeof vi.fn>;
  let sccLookups: ReturnType<typeof vi.fn>;

  const installSlots = () => {
    const catalog = ServiceLocator.getCatalogManager();
    const slots = Array.from({ length: 10 }, (_, i) => ({ id: i, sccNum: String(90000 + i), active: false, name: `Analyst Sat ${i}`, country: 'ANALSAT' }));

    catalog.objectCache = slots as never;
    sccLookups = vi.fn((scc: string) => {
      const i = Number(scc) - 90000;

      return i >= 0 && i < slots.length ? i : null;
    });
    vi.spyOn(catalog, 'sccNum2Id').mockImplementation(sccLookups as never);
    seed = vi.fn();
    vi.spyOn(catalog, 'seedDotPosition').mockImplementation(seed as never);
    sendSatEdit = vi.fn();
    catalog.satCruncherThread = { sendSatEdit } as never;
    orbitBuffer = vi.fn();
    vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData').mockImplementation(orbitBuffer as never);
    settingsManager.maxAnalystSats = 10;

    return catalog;
  };

  const run = (count = 1) => runBreakup(new Satellite({ tle1: TLE1, tle2: TLE2 }), params(count), epoch);

  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    AnalystSlotReservations.clear();
    vi.restoreAllMocks();
  });

  it('writes a debris-typed piece into the slot and seeds the render buffers on success', () => {
    const catalog = installSlots();
    const result = run(1);

    expect(result.createdIds).toEqual([0]);
    const piece = catalog.objectCache[0] as Satellite;

    expect(piece.name).toBe('Breakup Piece 1');
    expect(piece.type).toBe(SpaceObjectType.DEBRIS);
    expect(piece.active).toBe(true);
    expect(sendSatEdit).toHaveBeenCalledWith(0, piece.tle1, piece.tle2, true);
    expect(orbitBuffer).toHaveBeenCalledWith(0, piece.tle1, piece.tle2);
    expect(seed).toHaveBeenCalledWith(0);
  });

  it('counts a sub-orbital fragment as reentered and leaves the slot untouched', () => {
    const catalog = installSlots();
    const before = catalog.objectCache[0];

    vi.spyOn(core, 'buildFragmentTle').mockImplementation(() => {
      throw new core.SubOrbitalFragmentError('low');
    });
    const result = run(2);

    expect(result).toMatchObject({ createdIds: [], reenteredCount: 2, failedCount: 0, error: 'noFragmentsCreated' });
    expect(catalog.objectCache[0]).toBe(before);
    expect(sendSatEdit).not.toHaveBeenCalled();
  });

  it('counts any other TLE-build error as failed', () => {
    installSlots();
    vi.spyOn(core, 'buildFragmentTle').mockImplementation(() => {
      throw new Error('degenerate state');
    });

    expect(run(2)).toMatchObject({ createdIds: [], reenteredCount: 0, failedCount: 2 });
  });

  it('counts a fragment whose TLE cannot build a satellite as failed', () => {
    installSlots();
    vi.spyOn(core, 'buildFragmentTle').mockReturnValue({ tle1: 'garbage' as TleLine1, tle2: 'garbage' as TleLine2 });
    const result = run(1);

    expect(result.failedCount).toBe(1);
    expect(result.createdIds).toEqual([]);
    expect(sendSatEdit).not.toHaveBeenCalled();
  });

  it('counts a fragment that fails the altitude check as failed', () => {
    const catalog = installSlots();
    const before = catalog.objectCache[0];

    vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(0 as never);
    const result = run(1);

    expect(result).toMatchObject({ createdIds: [], failedCount: 1 });
    expect(catalog.objectCache[0]).toBe(before);
    expect(orbitBuffer).not.toHaveBeenCalled();
  });

  it('counts a fragment as failed when its slot number has no catalog id at injection time', () => {
    installSlots();
    // Slot selection looks the id up once; the injection lookup then misses.
    let calls = 0;

    sccLookups.mockImplementation((scc: string) => (++calls === 1 ? Number(scc) - 90000 : null));
    const result = run(1);

    expect(result).toMatchObject({ createdIds: [], failedCount: 1 });
    expect(sendSatEdit).not.toHaveBeenCalled();
  });
});
