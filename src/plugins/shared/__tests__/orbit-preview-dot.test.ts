import { ServiceLocator } from '@app/engine/core/service-locator';
import { OrbitPreview } from '@app/plugins/shared/orbit-preview';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ISS_1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9005' as TleLine1;
const ISS_2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000    05' as TleLine2;

describe('OrbitPreview preview dot', () => {
  let catalog: {
    getNextAvailableAnalystSat: ReturnType<typeof vi.fn>;
    addAnalystSat: ReturnType<typeof vi.fn>;
    satCruncherThread: { sendSatEdit: ReturnType<typeof vi.fn> };
    objectCache: Record<number, unknown>;
    seedDotPosition: ReturnType<typeof vi.fn>;
  };
  let orbitManager: { changeOrbitBufferData: ReturnType<typeof vi.fn> };
  let colorScheme: { notifyObjectsChanged: ReturnType<typeof vi.fn> };
  let addedSat: { name: string };

  beforeEach(() => {
    setupStandardEnvironment();
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(Date.UTC(2024, 0, 1, 12));
    addedSat = { name: 'Analyst Sat 7' };
    catalog = {
      getNextAvailableAnalystSat: vi.fn(() => ({ id: 7, sccNum: '80007' })),
      addAnalystSat: vi.fn(() => addedSat),
      satCruncherThread: { sendSatEdit: vi.fn() },
      objectCache: {},
      seedDotPosition: vi.fn(),
    };
    orbitManager = { changeOrbitBufferData: vi.fn() };
    colorScheme = { notifyObjectsChanged: vi.fn() };
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue({ createOrbitPath: vi.fn(() => ({ isGarbage: false })) } as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbitManager as never);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colorScheme as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reserves a slot, stamps its catalog number into both lines and names the dot', () => {
    new OrbitPreview().update(ISS_1, ISS_2);

    expect(catalog.getNextAvailableAnalystSat).toHaveBeenCalledTimes(1);
    const [t1, t2, id, scc] = catalog.addAnalystSat.mock.calls[0] as [string, string, number, string];

    expect(t1.substring(2, 7)).toBe('80007');
    expect(t2.substring(2, 7)).toBe('80007');
    expect(t1.substring(0, 2) + t1.substring(7)).toBe(ISS_1.substring(0, 2) + ISS_1.substring(7));
    expect(id).toBe(7);
    expect(scc).toBe('80007');
    expect(addedSat.name).not.toBe('Analyst Sat 7');
    expect(colorScheme.notifyObjectsChanged).toHaveBeenCalledTimes(1);
  });

  it('shows only the orbit line when no analyst slot is free', () => {
    catalog.getNextAvailableAnalystSat.mockReturnValue(null);
    new OrbitPreview().update(ISS_1, ISS_2);

    expect(catalog.addAnalystSat).not.toHaveBeenCalled();
    expect(colorScheme.notifyObjectsChanged).not.toHaveBeenCalled();
  });

  it('does not mark the dot active when the catalog refuses to add it, so the next update retries', () => {
    catalog.addAnalystSat.mockReturnValue(null);
    const preview = new OrbitPreview();

    preview.update(ISS_1, ISS_2);
    preview.update(ISS_1, ISS_2);

    expect(catalog.addAnalystSat).toHaveBeenCalledTimes(2);
    expect(catalog.getNextAvailableAnalystSat).toHaveBeenCalledTimes(1);
  });

  it('moves an already visible dot instead of adding it again', () => {
    const preview = new OrbitPreview();

    preview.update(ISS_1, ISS_2);
    const live = Object.create(Satellite.prototype) as Satellite;

    live.editTle = vi.fn();
    catalog.objectCache[7] = live;
    preview.update(ISS_1, ISS_2);

    expect(catalog.addAnalystSat).toHaveBeenCalledTimes(1);
    expect(catalog.satCruncherThread.sendSatEdit).toHaveBeenCalledWith(7, expect.stringContaining('80007'), expect.stringContaining('80007'), true);
    expect(orbitManager.changeOrbitBufferData).toHaveBeenCalledWith(7, expect.any(String), expect.any(String));
    expect(live.editTle).toHaveBeenCalledTimes(1);
    expect(catalog.seedDotPosition).toHaveBeenCalledWith(7);
  });

  it('survives a cached object that is not a Satellite while moving the dot', () => {
    const preview = new OrbitPreview();

    preview.update(ISS_1, ISS_2);
    catalog.objectCache[7] = { id: 7 };
    preview.update(ISS_1, ISS_2);

    expect(catalog.seedDotPosition).toHaveBeenCalledWith(7);
  });

  it('clear() does nothing to the catalog when no dot was reserved', () => {
    new OrbitPreview().clear();

    expect(catalog.satCruncherThread.sendSatEdit).not.toHaveBeenCalled();
    expect(colorScheme.notifyObjectsChanged).not.toHaveBeenCalled();
  });

  it('clear() returns the slot to an inactive analyst satellite and releases it', () => {
    const preview = new OrbitPreview();

    preview.update(ISS_1, ISS_2);
    colorScheme.notifyObjectsChanged.mockClear();
    catalog.objectCache[7] = defaultSat;
    preview.clear();

    expect(catalog.objectCache[7]).not.toBe(defaultSat);
    expect((catalog.objectCache[7] as Satellite).active).toBe(false);
    expect((catalog.objectCache[7] as Satellite).id).toBe(7);
    expect(catalog.satCruncherThread.sendSatEdit).toHaveBeenCalledWith(7, defaultSat.tle1, defaultSat.tle2, false);
    expect(orbitManager.changeOrbitBufferData).toHaveBeenCalledWith(7, defaultSat.tle1, defaultSat.tle2);
    expect(colorScheme.notifyObjectsChanged).toHaveBeenCalledTimes(1);

    // The slot was released: a second clear is a no-op and the next update reserves again.
    preview.clear();
    expect(colorScheme.notifyObjectsChanged).toHaveBeenCalledTimes(1);
    preview.update(ISS_1, ISS_2);
    expect(catalog.getNextAvailableAnalystSat).toHaveBeenCalledTimes(2);
  });

  it('clear() still releases the slot when the catalog throws', () => {
    const preview = new OrbitPreview();

    preview.update(ISS_1, ISS_2);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockImplementation(() => {
      throw new Error('catalog gone');
    });
    preview.clear();
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    preview.update(ISS_1, ISS_2);

    expect(catalog.getNextAvailableAnalystSat).toHaveBeenCalledTimes(2);
  });
});
