import { ServiceLocator } from '@app/engine/core/service-locator';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { BaseObject, Satellite, SpaceObjectType } from '@ootk/src/main';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { vi } from 'vitest';
import {
  addAnalystObject,
  exportCatalog,
  getNextAnalystSlot,
  notifyCatalogChanged,
  PluginApiUnavailableError,
  replaceActiveSensors,
  replaceCatalogObject,
  replaceStaticObjects,
  seedCatalogPositions,
  setDotPosition,
  setDotSensorFrame,
} from '../catalog-commands';

const exporter_ = vi.hoisted(() => ({
  exportTle2Csv: vi.fn(),
  exportTle2Txt: vi.fn(),
  exportTce: vi.fn(),
  exportSatInFov2Csv: vi.fn(),
}));

vi.mock('@app/app/data/catalog-exporter', () => ({ CatalogExporter: exporter_ }));

describe('catalog commands', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('throws PluginApiUnavailableError without a catalog', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValueOnce(null as never);
    expect(() => replaceCatalogObject(0, defaultSat)).toThrow(PluginApiUnavailableError);
  });

  it('replaceCatalogObject validates the slot and the id', () => {
    const cm = ServiceLocator.getCatalogManager();
    const sat = new Satellite({ ...defaultSat, id: 1 });

    expect(() => replaceCatalogObject(-1, sat)).toThrow(RangeError);
    expect(() => replaceCatalogObject(1.5, sat)).toThrow(RangeError);
    expect(() => replaceCatalogObject(0, sat)).toThrow(RangeError);
    expect(() => replaceCatalogObject(1, {} as BaseObject)).toThrow(TypeError);
  });

  it('replaceCatalogObject writes the object, syncs a TLE satellite and the Disposable restores the old one', () => {
    const cm = ServiceLocator.getCatalogManager();
    const previous = cm.objectCache[0];
    const sat = new Satellite({ ...defaultSat, id: 0, active: true });
    const sendSatEdit = vi.spyOn(cm.satCruncherThread, 'sendSatEdit');
    const orbit = vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData');
    const seed = vi.spyOn(cm, 'seedDotPosition');

    const undo = replaceCatalogObject(0, sat);

    expect(cm.objectCache[0]).toBe(sat);
    expect(sendSatEdit).toHaveBeenCalledWith(0, sat.tle1, sat.tle2, true);
    expect(orbit).toHaveBeenCalledWith(0, sat.tle1, sat.tle2);
    expect(seed).toHaveBeenCalledTimes(1);

    undo.dispose();
    expect(cm.objectCache[0]).toBe(previous);
    undo.dispose();
    expect(cm.objectCache[0]).toBe(previous);
  });

  it('replaceCatalogObject with sync false only writes the slot', () => {
    const cm = ServiceLocator.getCatalogManager();
    const sat = new Satellite({ ...defaultSat, id: 0 });
    const sendSatEdit = vi.spyOn(cm.satCruncherThread, 'sendSatEdit');

    replaceCatalogObject(0, sat, { sync: false });

    expect(cm.objectCache[0]).toBe(sat);
    expect(sendSatEdit).not.toHaveBeenCalled();
  });

  it('replaceCatalogObject seeds a self-propagating object from eci()', () => {
    const cm = ServiceLocator.getCatalogManager();
    const dots = ServiceLocator.getDotsManager();

    dots.positionData = new Float32Array(cm.objectCache.length * 3);
    const obj = new BaseObject({ id: 0, type: SpaceObjectType.BALLISTIC_MISSILE, name: 'RV' });

    (obj as unknown as { eci: () => unknown }).eci = () => ({ position: { x: 1, y: 2, z: 3 } });
    replaceCatalogObject(0, obj);

    expect(Array.from(dots.positionData.slice(0, 3))).toEqual([1, 2, 3]);
  });

  it('setDotPosition writes one object position into the dots buffer', () => {
    const dots = ServiceLocator.getDotsManager();

    dots.positionData = new Float32Array(12);

    expect(setDotPosition(2, { x: 4, y: 5, z: 6 })).toBe(true);
    expect(Array.from(dots.positionData.slice(6, 9))).toEqual([4, 5, 6]);
    expect(Array.from(dots.positionData.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('setDotPosition returns false past the buffer or without one, and rejects a bad id', () => {
    const dots = ServiceLocator.getDotsManager();

    dots.positionData = new Float32Array(6);
    expect(setDotPosition(2, { x: 1, y: 1, z: 1 })).toBe(false);
    expect(() => setDotPosition(-1, { x: 1, y: 1, z: 1 })).toThrow(RangeError);
    dots.positionData = undefined as unknown as Float32Array;
    expect(setDotPosition(0, { x: 1, y: 1, z: 1 })).toBe(false);
  });

  it('setDotSensorFrame writes the sensor ECEF position and the ECEF-to-ENU matrix the dot shader reads', () => {
    const dots = ServiceLocator.getDotsManager();

    dots.sensorEcef = new Float32Array(3);
    dots.ecefToEnu = new Float32Array(9);

    setDotSensorFrame([1, 2, 3], [1, 0, 0, 0, 1, 0, 0, 0, 1]);

    expect(Array.from(dots.sensorEcef)).toEqual([1, 2, 3]);
    expect(Array.from(dots.ecefToEnu)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('setDotPosition rejects a position that is not three finite numbers', () => {
    const dots = ServiceLocator.getDotsManager();

    dots.positionData = new Float32Array(6);
    expect(() => setDotPosition(0, { x: Number.NaN, y: 0, z: 0 })).toThrow(TypeError);
    expect(() => setDotPosition(0, { x: 0, y: Infinity, z: 0 })).toThrow(TypeError);
    expect(() => setDotPosition(0, null as never)).toThrow(TypeError);
    expect(Array.from(dots.positionData)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('setDotSensorFrame rejects a frame of the wrong size or with non-finite values, writing nothing', () => {
    const dots = ServiceLocator.getDotsManager();

    dots.sensorEcef = new Float32Array(3);
    dots.ecefToEnu = new Float32Array(9);

    expect(() => setDotSensorFrame([1, 2], [1, 0, 0, 0, 1, 0, 0, 0, 1])).toThrow(RangeError);
    expect(() => setDotSensorFrame([1, 2, 3], [1, 0, 0])).toThrow(RangeError);
    expect(() => setDotSensorFrame([1, 2, Number.NaN], [1, 0, 0, 0, 1, 0, 0, 0, 1])).toThrow(RangeError);
    expect(Array.from(dots.sensorEcef)).toEqual([0, 0, 0]);
  });

  it('replaceActiveSensors makes one sensor primary and sets the secondaries in one step', () => {
    const sm = ServiceLocator.getSensorManager();
    const primary = new DetailedSensor({ ...defaultSensor, objName: 'P-SITE' });
    const second = new DetailedSensor({ ...defaultSensor, objName: 'S-SITE' });
    const setSensor = vi.spyOn(sm, 'addSecondarySensor');

    replaceActiveSensors(primary, [second]);

    expect(sm.secondarySensors).toEqual([second]);
    expect(setSensor).toHaveBeenCalledWith(primary, true);
  });

  it('replaceActiveSensors validates its input and changes nothing on a bad call', () => {
    const sm = ServiceLocator.getSensorManager();
    const primary = new DetailedSensor({ ...defaultSensor, objName: 'P-SITE' });
    const before = sm.secondarySensors;

    expect(() => replaceActiveSensors({} as never, [])).toThrow(TypeError);
    expect(() => replaceActiveSensors(primary, [{} as never])).toThrow(TypeError);
    expect(() => replaceActiveSensors(primary, [primary])).toThrow(RangeError);
    expect(sm.secondarySensors).toBe(before);
  });

  it('the Disposable leaves a slot alone that someone else filled since', () => {
    const cm = ServiceLocator.getCatalogManager();
    const first = new Satellite({ ...defaultSat, id: 0 });
    const second = new Satellite({ ...defaultSat, id: 0 });

    const undo = replaceCatalogObject(0, first, { sync: false });

    replaceCatalogObject(0, second, { sync: false });
    undo.dispose();
    expect(cm.objectCache[0]).toBe(second);
  });

  it('getNextAnalystSlot returns a frozen id and catalog number or null', () => {
    const cm = ServiceLocator.getCatalogManager();

    vi.spyOn(cm, 'getNextAvailableAnalystSat').mockReturnValueOnce(new Satellite({ ...defaultSat, id: 5, sccNum: '90005' }));
    const slot = getNextAnalystSlot();

    expect(slot).toEqual({ id: 5, sccNum: '90005' });
    expect(Object.isFrozen(slot)).toBe(true);

    vi.spyOn(cm, 'getNextAvailableAnalystSat').mockReturnValueOnce(null);
    expect(getNextAnalystSlot({ startOffset: 0, endOffset: 1 })).toBeNull();
  });

  it('addAnalystObject validates and delegates to the catalog', () => {
    const cm = ServiceLocator.getCatalogManager();
    const add = vi.spyOn(cm, 'addAnalystSat').mockReturnValueOnce(null);

    expect(() => addAnalystObject({ id: -3, tle1: defaultSat.tle1, tle2: defaultSat.tle2 })).toThrow(RangeError);
    expect(addAnalystObject({ id: 0, tle1: defaultSat.tle1, tle2: defaultSat.tle2, sccNum: '90000' })).toBeNull();
    expect(add).toHaveBeenCalledWith(defaultSat.tle1, defaultSat.tle2, 0, '90000');
  });

  it('seedCatalogPositions validates ids and seeds once per call', () => {
    const cm = ServiceLocator.getCatalogManager();
    const one = vi.spyOn(cm, 'seedDotPosition');
    const many = vi.spyOn(cm, 'seedDotPositions');

    expect(() => seedCatalogPositions([-1])).toThrow(RangeError);
    seedCatalogPositions([0]);
    seedCatalogPositions([0, 0]);
    expect(one).toHaveBeenCalledTimes(1);
    expect(many).toHaveBeenCalledTimes(1);
  });

  it('notifyCatalogChanged refreshes colours once', () => {
    const csm = ServiceLocator.getColorSchemeManager();
    const spy = vi.spyOn(csm, 'notifyObjectsChanged');

    notifyCatalogChanged();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('replaceStaticObjects removes, appends, follows the star flag and disposes its own entries', () => {
    const cm = ServiceLocator.getCatalogManager();

    cm.staticSet = [{ id: 1, name: 'OLD STAR', type: SpaceObjectType.STAR }];
    const star = { id: 2, name: 'NEW STAR', type: SpaceObjectType.STAR };
    const undo = replaceStaticObjects((e) => e.name === 'OLD STAR', [star]);

    expect(cm.staticSet).toEqual([star]);
    expect(cm.isStarManagerLoaded).toBe(true);
    undo.dispose();
    expect(cm.staticSet).toEqual([]);
    expect(cm.isStarManagerLoaded).toBe(false);
    expect(() => replaceStaticObjects(null, [{ name: 1 } as never])).toThrow(TypeError);
  });

  it('exportCatalog rejects an unknown format', () => {
    expect(() => exportCatalog('xml' as never, [])).toThrow(RangeError);
    expect(() => exportCatalog('tce', null as never)).toThrow(TypeError);
  });

  it('exportCatalog without ids writes the whole catalog, analysts dropped by default', async () => {
    const cm = ServiceLocator.getCatalogManager();

    await exportCatalog('tle-csv');
    expect(exporter_.exportTle2Csv).toHaveBeenCalledWith(cm.objectCache, true);
    await exportCatalog('tle-txt', undefined, { linesPerObject: 3, includeAnalysts: true });
    expect(exporter_.exportTle2Txt).toHaveBeenCalledWith(cm.objectCache, 3, false);
  });

  it('exportCatalog resolves ids to catalog objects in the order given', async () => {
    const cm = ServiceLocator.getCatalogManager();

    await exportCatalog('tce', [1, 0]);
    expect(exporter_.exportTce).toHaveBeenCalledWith([cm.getObject(1), cm.getObject(0)], true);
  });

  it('exportCatalog rejects ids that are not in the catalog, synchronously', () => {
    expect(() => exportCatalog('tle-csv', [-1])).toThrow(RangeError);
    expect(() => exportCatalog('tle-csv', [9_999_999])).toThrow(RangeError);
  });

  it('exportCatalog throws PluginApiUnavailableError without a catalog', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValueOnce(null as never);
    expect(() => exportCatalog('tle-csv')).toThrow(PluginApiUnavailableError);
  });
});
