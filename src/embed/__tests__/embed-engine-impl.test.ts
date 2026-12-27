import { CameraType } from '@app/engine/camera/camera-type';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { SurfaceLine } from '@app/engine/rendering/line-manager/surface-line';
import { SatLabelMode } from '@app/settings/ui-settings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeepTrackEmbedEngine } from '../embed-engine-impl';

vi.mock('@app/engine/rendering/line-manager/sensor-marker-line', () => ({
  SensorMarkerLine: class {
    constructor(
      public sensor: unknown,
      public tag: string,
      public color: unknown
    ) {}
  },
}));

const sl = (name: string, value: unknown) => vi.spyOn(ServiceLocator as never, name as never).mockReturnValue(value as never);

describe('KeepTrackEmbedEngine adapter', () => {
  let engine: KeepTrackEmbedEngine;

  beforeEach(() => {
    engine = new KeepTrackEmbedEngine('scenario');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete (window as unknown as Record<string, unknown>).keepTrack;
  });

  describe('isEngineReady', () => {
    it('is false until keepTrack is ready and the catalog has objects', () => {
      sl('getCatalogManager', { objectCache: [1] });
      expect(engine.isEngineReady()).toBe(false);
      (window as unknown as Record<string, unknown>).keepTrack = { isReady: true };
      expect(engine.isEngineReady()).toBe(true);
      sl('getCatalogManager', { objectCache: [] });
      expect(engine.isEngineReady()).toBe(false);
      sl('getCatalogManager', undefined);
      expect(engine.isEngineReady()).toBe(false);
    });
  });

  describe('selection', () => {
    it('getSelectedId returns the manager selection or -1', () => {
      const spy = vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue({ selectedSat: 42 } as never);

      expect(engine.getSelectedId()).toBe(42);
      spy.mockReturnValue(null as never);
      expect(engine.getSelectedId()).toBe(-1);
    });
  });

  describe('getObjectData', () => {
    it('returns TLE data for satellites only', () => {
      const sat = { isSatellite: () => true, name: 'ISS', sccNum: '25544', tle1: 'a', tle2: 'b' };
      const getObject = vi.fn().mockReturnValue(sat);

      sl('getCatalogManager', { getObject });
      expect(engine.getObjectData(3)).toEqual({ id: 3, name: 'ISS', norad: '25544', tle1: 'a', tle2: 'b' });
      getObject.mockReturnValue({ isSatellite: () => false });
      expect(engine.getObjectData(3)).toBeNull();
      getObject.mockReturnValue(null);
      expect(engine.getObjectData(3)).toBeNull();
    });
  });

  describe('slots', () => {
    it('allocateSlot uses the mode start offset and maps the slot', () => {
      const getNext = vi.fn().mockReturnValue({ id: 7, sccNum: '90007', extra: 1 });

      sl('getCatalogManager', { getNextAvailableAnalystSat: getNext });
      settingsManager.maxAnalystSats = 100;
      expect(engine.allocateSlot()).toEqual({ id: 7, sccNum: '90007' });
      expect(getNext).toHaveBeenCalledWith(0, 100);
      getNext.mockReturnValue(null);
      expect(new KeepTrackEmbedEngine('full').allocateSlot()).toBeNull();
      expect(getNext).toHaveBeenLastCalledWith(500, 100);
    });

    it('activateSlot names the sat, marks it operational and notifies', () => {
      const sat: Record<string, unknown> = {};
      const addAnalystSat = vi.fn().mockReturnValue(sat);
      const notify = vi.fn();

      sl('getCatalogManager', { addAnalystSat });
      sl('getColorSchemeManager', { notifyObjectsChanged: notify });
      expect(engine.activateSlot(5, { tle1: 't1', tle2: 't2', sccNum: '9', name: 'N' } as never)).toBe(true);
      expect(addAnalystSat).toHaveBeenCalledWith('t1', 't2', 5, '9');
      expect(sat.name).toBe('N');
      expect(sat.status).toBe('+');
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('activateSlot returns false when the engine throws or returns nothing', () => {
      const addAnalystSat = vi.fn().mockImplementation(() => {
        throw new Error('bad');
      });

      sl('getCatalogManager', { addAnalystSat });
      expect(engine.activateSlot(5, { tle1: 'a', tle2: 'b' } as never)).toBe(false);
      addAnalystSat.mockReturnValue(null);
      expect(engine.activateSlot(5, { tle1: 'a', tle2: 'b' } as never)).toBe(false);
    });
  });

  describe('editObjects and releaseSlots', () => {
    it('editObjects is a no-op for an empty batch', () => {
      const getCatalogManager = sl('getCatalogManager', {});

      engine.editObjects([]);
      expect(getCatalogManager).not.toHaveBeenCalled();
    });

    it('editObjects sends batch edits and updates cached satellites', () => {
      const sendSatEditBatch = vi.fn();
      const seedDotPositions = vi.fn();
      const obj = { editTle: vi.fn(), name: '' };
      const cat = { satCruncherThread: { sendSatEditBatch }, objectCache: { 1: obj }, seedDotPositions };
      const changeOrbitBuffersFor = vi.fn();

      sl('getCatalogManager', cat);
      sl('getOrbitManager', { changeOrbitBuffersFor });
      engine.editObjects([
        { id: 1, tle: { tle1: 'a1', tle2: 'a2', name: 'One' } as never },
        { id: 2, tle: { tle1: 'b1', tle2: 'b2', name: 'Two' } as never },
      ]);
      expect(sendSatEditBatch).toHaveBeenCalledWith([1, 2], ['a1', 'b1'], ['a2', 'b2']);
      expect(changeOrbitBuffersFor).toHaveBeenCalledWith([1, 2], ['a1', 'b1'], ['a2', 'b2']);
      expect(obj.editTle).toHaveBeenCalledWith('a1', 'a2');
      expect(obj.name).toBe('One');
      expect(seedDotPositions).toHaveBeenCalledWith([1, 2]);
    });

    it('editObjects notifies the colour schemes once, after the names were written', () => {
      const obj1 = { editTle: vi.fn(), name: 'OBJECT A' };
      const obj2 = { editTle: vi.fn(), name: 'OBJECT B' };
      const cat = { satCruncherThread: { sendSatEditBatch: vi.fn() }, objectCache: { 1: obj1, 2: obj2 }, seedDotPositions: vi.fn() };
      const namesAtNotify: string[][] = [];
      const notify = vi.spyOn(engine, 'notifyObjectsChanged').mockImplementation(() => {
        namesAtNotify.push([obj1.name, obj2.name]);
      });

      sl('getCatalogManager', cat);
      sl('getOrbitManager', { changeOrbitBuffersFor: vi.fn() });
      engine.editObjects([
        { id: 1, tle: { tle1: 'a1', tle2: 'a2', name: 'STARLINK-1' } as never },
        { id: 2, tle: { tle1: 'b1', tle2: 'b2', name: 'ISS (ZARYA)' } as never },
      ]);

      expect(notify).toHaveBeenCalledTimes(1);
      expect(namesAtNotify).toEqual([['STARLINK-1', 'ISS (ZARYA)']]);
    });

    it('editObject notifies the colour schemes after the name was written', () => {
      const obj = { editTle: vi.fn(), name: 'OBJECT A' };
      const cat = { satCruncherThread: { sendSatEdit: vi.fn() }, objectCache: { 1: obj }, seedDotPosition: vi.fn() };
      const namesAtNotify: string[] = [];
      const notify = vi.spyOn(engine, 'notifyObjectsChanged').mockImplementation(() => {
        namesAtNotify.push(obj.name);
      });

      sl('getCatalogManager', cat);
      sl('getOrbitManager', { changeOrbitBufferData: vi.fn() });
      engine.editObject(1, { tle1: 'a1', tle2: 'a2', name: 'STARLINK-1' } as never);

      expect(notify).toHaveBeenCalledTimes(1);
      expect(namesAtNotify).toEqual(['STARLINK-1']);
    });

    it('releaseSlots ignores empty input', () => {
      const getCatalogManager = sl('getCatalogManager', {});

      engine.releaseSlots([]);
      expect(getCatalogManager).not.toHaveBeenCalled();
    });

    it('releaseSlots deactivates live objects only and notifies', () => {
      const sendSatEditBatch = vi.fn();
      const live = { active: true, tle1: 'x1', tle2: 'x2' };
      const notify = vi.fn();

      sl('getCatalogManager', { satCruncherThread: { sendSatEditBatch }, objectCache: { 4: live } });
      sl('getColorSchemeManager', { notifyObjectsChanged: notify });
      engine.releaseSlots([4, 9]);
      expect(live.active).toBe(false);
      expect(sendSatEditBatch).toHaveBeenCalledWith([4], ['x1'], ['x2'], [false]);
      expect(notify).toHaveBeenCalled();
    });

    it('notifyObjectsChanged tolerates a missing color manager', () => {
      const getColors = sl('getColorSchemeManager', undefined);

      engine.notifyObjectsChanged();
      expect(getColors).toHaveBeenCalledTimes(1);
    });
  });

  describe('camera', () => {
    const makeCam = (type: CameraType) => ({
      cameraType: type,
      state: { camDistBuffer: 1000, maxDistanceFromTarget: 500, minDistanceFromTarget: 100 } as Record<string, unknown>,
      lookAtLatLon: vi.fn(),
      flatMapZoom: 0,
      flatMapPanX: 0,
      flatMapPanY: 0,
    });

    it('setCamera writes mode and widens distance clamps, then re-asserts on timers', () => {
      vi.useFakeTimers();
      const cam = makeCam(CameraType.FLAT_MAP);

      sl('getMainCamera', cam);
      engine.setCamera('earth', 20000);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_EARTH);
      expect(cam.state.camDistBuffer).toBe(20000);
      expect(cam.state.maxDistanceFromTarget).toBe(20000);
      expect(cam.state.minDistanceFromTarget).toBe(100);
      expect(cam.state.isZoomIn).toBe(false);
      expect(cam.state.camZoomSnappedOnSat).toBe(true);
      cam.state.camDistBuffer = 1;
      vi.advanceTimersByTime(1300);
      expect(cam.state.camDistBuffer).toBe(20000);
    });

    it('setCamera lowers the minimum clamp for close distances and skips without distance', () => {
      const cam = makeCam(CameraType.FIXED_TO_EARTH);

      sl('getMainCamera', cam);
      engine.setCamera('earth', 50);
      expect(cam.state.minDistanceFromTarget).toBe(50);
      expect(cam.state.isZoomIn).toBe(true);
      const cam2 = makeCam(CameraType.FIXED_TO_EARTH);

      sl('getMainCamera', cam2);
      engine.setCamera(undefined, undefined);
      expect(cam2.state.camDistBuffer).toBe(1000);
    });

    it('applyView_ centres a globe camera on a ground point', () => {
      const cam = makeCam(CameraType.FIXED_TO_EARTH);
      const now = new Date();

      sl('getMainCamera', cam);
      sl('getTimeManager', { simulationTimeObj: now });
      engine.setCamera(undefined, undefined, { center: { lat: 10, lon: 20 } });
      expect(cam.lookAtLatLon).toHaveBeenCalledWith(10, 20, undefined, now);
    });

    it('applyView_ pans and zooms a flat map, wrapping longitude', () => {
      const cam = makeCam(CameraType.FLAT_MAP);

      sl('getMainCamera', cam);
      engine.setCamera(undefined, undefined, { center: { lat: 0, lon: 190 }, zoom: 3 });
      expect(cam.flatMapZoom).toBe(3);
      expect(cam.flatMapPanY).toBe(0);
      expect(cam.flatMapPanX).toBeLessThan(0);
      const cam2 = makeCam(CameraType.FLAT_MAP);

      sl('getMainCamera', cam2);
      engine.setCamera(undefined, undefined, { zoom: 2 });
      expect(cam2.flatMapZoom).toBe(2);
      expect(cam2.flatMapPanX).toBe(0);
    });
  });

  describe('sensors', () => {
    it('setActiveSensorSet replaces active sensors and restores the camera view', () => {
      const removeSensor = vi.fn();
      const addSecondarySensor = vi.fn();
      const active = [{ objName: 'old' }];
      const state = { zoomTarget: 0.4, camPitchTarget: 1, camYawTarget: 2, earthCenteredPitch: 3, earthCenteredYaw: 4, isAutoPitchYawToTarget: false, isAutoRotate: true };
      const changeZoom = vi.fn();

      sl('getSensorManager', { getAllActiveSensors: () => active, removeSensor, addSecondarySensor });
      sl('getMainCamera', { state, changeZoom });
      addSecondarySensor.mockImplementation(() => {
        state.camPitchTarget = 99;
        state.isAutoRotate = false;
      });
      engine.setActiveSensorSet([{ objName: 'a' }, { objName: 'b' }] as never);
      expect(removeSensor).toHaveBeenCalledWith(active[0]);
      expect(addSecondarySensor).toHaveBeenNthCalledWith(1, { objName: 'a' }, true);
      expect(addSecondarySensor).toHaveBeenNthCalledWith(2, { objName: 'b' });
      expect(state.camPitchTarget).toBe(1);
      expect(state.isAutoRotate).toBe(true);
      expect(changeZoom).toHaveBeenCalledWith(0.4);
    });

    it('setActiveSensorSet skips zoom restore out of range and runs without a camera', () => {
      const addSecondarySensor = vi.fn();
      const changeZoom = vi.fn();
      const manager = { getAllActiveSensors: () => [], removeSensor: vi.fn(), addSecondarySensor };

      sl('getSensorManager', manager);
      sl('getMainCamera', { state: { zoomTarget: -1 }, changeZoom });
      engine.setActiveSensorSet([{ objName: 'a' }] as never);
      expect(changeZoom).not.toHaveBeenCalled();
      sl('getMainCamera', undefined);
      engine.setActiveSensorSet([{ objName: 'b' }] as never);
      expect(addSecondarySensor).toHaveBeenCalledTimes(2);
    });
  });

  describe('lines', () => {
    it('addLine builds object to object lines', () => {
      const line = { id: 'l' };
      const createObjToObj = vi.spyOn(lineManagerInstance, 'createObjToObj').mockReturnValue(line as never);

      sl('getCatalogManager', { getObject: (id: number) => ({ id }) });
      expect(engine.addLine({ kind: 'objToObj', fromId: 1, toId: 2, color: [1, 0, 0, 1] } as never)).toBe(line);
      expect(createObjToObj).toHaveBeenCalledWith({ id: 1 }, { id: 2 }, [1, 0, 0, 1]);
      createObjToObj.mockReturnValue(undefined as never);
      expect(engine.addLine({ kind: 'objToObj', fromId: 1, toId: 2, color: [1, 0, 0, 1] } as never)).toBeNull();
    });

    it('addLine builds sensor lines and reports the appended line', () => {
      const lines = lineManagerInstance.lines;
      const fresh = { id: 'new' };
      const fov = vi.spyOn(lineManagerInstance, 'createSensorToSatFovOnly').mockImplementation(() => {
        lines.push(fresh as never);
      });
      const full = vi.spyOn(lineManagerInstance, 'createSensorToSat').mockImplementation(() => undefined as never);

      sl('getCatalogManager', { getObject: (id: number) => ({ id }) });
      const base = lines.length;

      expect(engine.addLine({ kind: 'sensor', objectId: 3, sensor: { objName: 's' }, fovOnly: true, color: [1, 1, 1, 1] } as never)).toBe(fresh);
      expect(fov).toHaveBeenCalled();
      expect(engine.addLine({ kind: 'sensor', objectId: 3, sensor: { objName: 's' }, color: [1, 1, 1, 1] } as never)).toBeNull();
      expect(full).toHaveBeenCalled();
      lines.length = base;
    });

    it('updateSurfaceLine only updates real surface lines', () => {
      const surf = Object.create(SurfaceLine.prototype) as SurfaceLine;

      surf.setColor = vi.fn();
      surf.setStrips = vi.fn();
      engine.updateSurfaceLine(surf, { strips: [[1]], color: [1, 2, 3, 1], dashed: true, fillCenter: { lat: 1, lon: 2 } } as never);
      expect(surf.setColor).toHaveBeenCalledWith([1, 2, 3, 1]);
      expect(surf.setStrips).toHaveBeenCalledWith([[1]], true, { center: { lat: 1, lon: 2 } });
      engine.updateSurfaceLine(surf, { strips: [], color: [0, 0, 0, 1], dashed: false } as never);
      expect(surf.setStrips).toHaveBeenLastCalledWith([], false, undefined);
      const other = { setColor: vi.fn() };

      engine.updateSurfaceLine(other as never, { strips: [], color: [0, 0, 0, 1] } as never);
      expect(other.setColor).not.toHaveBeenCalled();
    });
  });

  describe('settings flags', () => {
    it('applyRuntimeUi maps each boolean flag onto settings', () => {
      const s = settingsManager as unknown as Record<string, boolean>;

      engine.applyRuntimeUi({ keyboard: false, contextMenu: true, toasts: false, hover: true });
      expect(s.isDisableKeyboard).toBe(true);
      expect(s.isAllowRightClick).toBe(true);
      expect(s.isDisableToasts).toBe(true);
      expect(s.enableHoverOverlay).toBe(true);
      expect(s.enableHoverOrbits).toBe(true);
      engine.applyRuntimeUi({ keyboard: true, toasts: true, hover: false });
      expect(s.isDisableKeyboard).toBe(false);
      expect(s.isDisableToasts).toBe(false);
      expect(s.enableHoverOverlay).toBe(false);
      expect(s.isAllowRightClick).toBe(true);
    });

    it('applyLayers sets day/night, graticule and label mode', () => {
      const s = settingsManager as unknown as Record<string, unknown>;

      engine.applyLayers({ dayNight: false, graticule: true, allLabels: true });
      expect(s.isDrawNightAsDay).toBe(true);
      expect(s.isDrawGraticule).toBe(true);
      expect(s.satLabelMode).toBe(SatLabelMode.ALL);
      engine.applyLayers({ allLabels: false });
      expect(s.satLabelMode).toBe(SatLabelMode.OFF);
    });

    it('applyLayers tracks host orbits and hooks the update loop once', () => {
      const removeInViewOrbit = vi.fn();
      const addInViewOrbit = vi.fn();
      const drawOrbitsSettingChanged = vi.fn();
      const handlers: Array<() => void> = [];
      const on = vi.fn((_e: EventBusEvent, cb: () => void) => handlers.push(cb));

      sl('getOrbitManager', { removeInViewOrbit, addInViewOrbit, drawOrbitsSettingChanged });
      vi.spyOn(EventBus, 'getInstance').mockReturnValue({ on } as never);
      engine.applyLayers({ orbitIds: [1, 2] });
      expect(drawOrbitsSettingChanged).toHaveBeenCalledTimes(1);
      expect(on).toHaveBeenCalledTimes(1);
      engine.applyLayers({ orbitIds: [2, 3] });
      expect(removeInViewOrbit).toHaveBeenCalledWith(1);
      expect(removeInViewOrbit).not.toHaveBeenCalledWith(2);
      expect(on).toHaveBeenCalledTimes(1);
      handlers[0]();
      expect(addInViewOrbit.mock.calls.map((c) => c[0])).toEqual([2, 3]);
      addInViewOrbit.mockClear();
      engine.applyLayers({ orbitIds: [] });
      handlers[0]();
      expect(addInViewOrbit).not.toHaveBeenCalled();
    });
  });

  describe('colors and labels', () => {
    it('setObjectColors applies each override and tolerates no manager', () => {
      const setObjectColorOverride = vi.fn();

      sl('getColorSchemeManager', { setObjectColorOverride });
      engine.setObjectColors([
        [1, [1, 0, 0, 1] as never],
        [2, null],
      ]);
      expect(setObjectColorOverride.mock.calls).toEqual([
        [1, [1, 0, 0, 1]],
        [2, null],
      ]);
      sl('getColorSchemeManager', undefined);
      engine.setObjectColors([[3, null]]);
      expect(setObjectColorOverride).toHaveBeenCalledTimes(2);
    });

    it('setObjectLabels builds sensor and host specs and drops unlocatable labels', () => {
      const setHostLabels = vi.fn();

      sl('getSatLabelManager', { setHostLabels });
      engine.setObjectLabels([
        { text: 'S', sensor: { objName: 'Eglin', lat: 30, lon: -86, alt: 0.03 }, color: [1, 2, 3, 4] },
        { text: 'NoAlt', sensor: { objName: 'X', lat: 1, lon: 2 } },
        { text: 'Bad', sensor: { objName: 'Y' } },
        { text: 'H', id: 7 },
        { text: 'Nothing' },
      ] as never);
      expect(setHostLabels).toHaveBeenCalledWith([
        { key: 'sensor:Eglin', text: 'S', ground: { latDeg: 30, lonDeg: -86, altKm: 0.03 }, color: [1, 2, 3] },
        { key: 'sensor:X', text: 'NoAlt', ground: { latDeg: 1, lonDeg: 2, altKm: 0 }, color: undefined },
        { key: 'host:7', text: 'H', satId: 7, color: undefined },
      ]);
      sl('getSatLabelManager', undefined);
      engine.setObjectLabels([]);
      expect(setHostLabels).toHaveBeenCalledTimes(1);
    });

    it('setMarkerLabels maps markers to ground labels', () => {
      const setMarkerLabels = vi.fn();

      sl('getSatLabelManager', { setMarkerLabels });
      engine.setMarkerLabels([
        { key: 'a', text: 'A', latDeg: 1, lonDeg: 2, color: [9, 8, 7, 1] },
        { key: 'b', text: 'B', latDeg: 3, lonDeg: 4 },
      ] as never);
      expect(setMarkerLabels).toHaveBeenCalledWith([
        { key: 'marker:a', text: 'A', ground: { latDeg: 1, lonDeg: 2, altKm: 0 }, color: [9, 8, 7] },
        { key: 'marker:b', text: 'B', ground: { latDeg: 3, lonDeg: 4, altKm: 0 }, color: undefined },
      ]);
    });

    it('setSensorStyle replaces the previous marker line', () => {
      const add = vi.spyOn(lineManagerInstance, 'add').mockImplementation(() => undefined as never);
      const removeLine = vi.spyOn(lineManagerInstance, 'removeLine').mockImplementation(() => undefined as never);
      const sensor = { objName: 'Eglin' } as never;

      engine.setSensorStyle(sensor, { color: [1, 0, 0, 1] as never });
      expect(add).toHaveBeenCalledTimes(1);
      engine.setSensorStyle(sensor, { color: [0, 1, 0, 1] as never });
      expect(removeLine).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledTimes(2);
      engine.setSensorStyle(sensor, {});
      expect(removeLine).toHaveBeenCalledTimes(2);
      expect(add).toHaveBeenCalledTimes(2);
    });
  });

  describe('captureFrame', () => {
    const setup = (ctx: unknown, blob: Blob | null) => {
      let endOfDraw: (() => void) | undefined;
      const emit = vi.fn();

      vi.spyOn(EventBus, 'getInstance').mockReturnValue({
        on: (evt: EventBusEvent, cb: () => void) => {
          if (evt === EventBusEvent.endOfDraw) {
            endOfDraw = cb;
          }
        },
        emit,
      } as never);
      sl('getRenderer', { domElement: { width: 20, height: 10 } });
      const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (cb: (b: Blob | null) => void) => cb(blob) };

      vi.spyOn(document, 'createElement').mockReturnValue(canvas as never);

      return { fire: () => endOfDraw?.(), emit, canvas };
    };

    it('resolves with the encoded blob after the next frame and emits the composite event', async () => {
      const drawImage = vi.fn();
      const blob = new Blob(['x']);
      const { fire, emit, canvas } = setup({ drawImage }, blob);
      const p = engine.captureFrame();

      fire();
      await expect(p).resolves.toBe(blob);
      expect(canvas.width).toBe(20);
      expect(drawImage).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith(EventBusEvent.screenshotComposite, { drawImage }, 20, 10);
    });

    it('falls back after 2s, rejecting when there is no 2d context', async () => {
      vi.useFakeTimers();
      setup(null, null);
      const p = engine.captureFrame();
      const assertion = expect(p).rejects.toMatchObject({ code: 'INTERNAL' });

      await vi.advanceTimersByTimeAsync(2100);
      await assertion;
    });

    it('rejects when encoding yields no blob', async () => {
      const { fire } = setup({ drawImage: vi.fn() }, null);
      const p = engine.captureFrame();

      fire();
      await expect(p).rejects.toMatchObject({ code: 'INTERNAL' });
    });
  });
});
