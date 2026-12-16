import { AnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { classifyAnalystSat, clearAnalystSats, listAnalystSats, PluginApiUnavailableError, releaseAnalystSlots } from '@keeptrack/plugin-api';
import { Satellite } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const TLE1 = '1 90000U 58002B   24001.00000000  .00000000  00000-0  00000-0 0  9990';
const TLE2 = '2 90000  34.2500 100.0000 1800000 100.0000 260.0000 10.84000000    05';

const analyst = (id: number, name: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Satellite({ id, name, sccNum: String(90000 + id), tle1: TLE1 as never, tle2: TLE2 as never, active: true }), extra);

describe('analyst satellite view and commands', () => {
  let catalog: ReturnType<typeof ServiceLocator.getCatalogManager>;

  beforeEach(() => {
    setupStandardEnvironment();
    catalog = ServiceLocator.getCatalogManager();
    catalog.objectCache = [
      analyst(0, 'Created'),
      analyst(1, 'Breakup Piece 1'),
      analyst(2, 'Breakup Piece 2'),
      analyst(3, 'Clone', { derivedFromSccNum: '25544' }),
      analyst(4, 'Inactive', { active: false }),
    ];
    vi.spyOn(catalog, 'sccNum2Id').mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies maneuver clones, breakup pieces and created satellites', () => {
    expect(classifyAnalystSat(catalog.objectCache[0] as Satellite)).toBe('created');
    expect(classifyAnalystSat(catalog.objectCache[1] as Satellite)).toBe('breakup');
    expect(classifyAnalystSat(catalog.objectCache[3] as Satellite)).toBe('maneuver');
  });

  it('lists active analyst satellites by kind and skips reserved slots', () => {
    expect(listAnalystSats().map((s) => s.id)).toEqual([0, 1, 2, 3]);
    expect(listAnalystSats('breakup').map((s) => s.id)).toEqual([1, 2]);
    vi.spyOn(AnalystSlotReservations, 'isReserved').mockImplementation((scc: string) => scc === '90001');
    expect(listAnalystSats('breakup').map((s) => s.id)).toEqual([2]);
  });

  it('returns an empty list when the analyst block is missing', () => {
    vi.spyOn(catalog, 'sccNum2Id').mockReturnValue(null);
    expect(listAnalystSats()).toEqual([]);
  });

  it('releaseAnalystSlots deactivates each slot and turns it back into a payload placeholder', () => {
    releaseAnalystSlots([1, 2]);
    expect((catalog.objectCache[1] as Satellite).active).toBe(false);
    expect((catalog.objectCache[2] as Satellite).active).toBe(false);
    expect((catalog.objectCache[0] as Satellite).active).toBe(true);
  });

  it('releaseAnalystSlots rejects an id that is not a catalog index', () => {
    expect(() => releaseAnalystSlots([-1])).toThrow(RangeError);
  });

  it('clearAnalystSats releases the slots and refreshes colours once; no-op for an empty list', () => {
    const notify = vi.spyOn(ServiceLocator.getColorSchemeManager(), 'notifyObjectsChanged');

    clearAnalystSats([]);
    expect(notify).not.toHaveBeenCalled();
    clearAnalystSats([3]);
    expect((catalog.objectCache[3] as Satellite).active).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('throws PluginApiUnavailableError before the catalog exists', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(null as never);
    expect(() => listAnalystSats()).toThrow(PluginApiUnavailableError);
  });
});
