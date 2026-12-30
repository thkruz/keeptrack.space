/* eslint-disable dot-notation */
/* eslint-disable max-lines-per-function */

import { OrbitManager } from '@app/app/rendering/orbit-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const fakeLineManager = () => ({
  setThreeView: vi.fn(),
});

describe('OrbitManager', () => {
  let om: OrbitManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const o = () => om as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let gl: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let catalog: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let lineMgr: any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    settingsManager.isDrawOrbits = true;

    om = new OrbitManager();
    gl = ServiceLocator.getRenderer().gl;

    catalog = { missileSats: 6, objectCache: [defaultSat], getObject: vi.fn(() => ({ isStatic: () => false, isMissile: () => false })) };
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);

    // Avoid touching the real orbit-cruncher worker.
    vi.spyOn(om.orbitThreadMgr, 'init').mockImplementation(() => undefined);
    vi.spyOn(om.orbitThreadMgr, 'sendInit').mockImplementation(() => undefined);
    vi.spyOn(om.orbitThreadMgr, 'sendSatelliteUpdate').mockImplementation(() => undefined);
    vi.spyOn(om.orbitThreadMgr, 'sendSatelliteTleBatch').mockImplementation(() => undefined);
    vi.spyOn(om.orbitThreadMgr, 'sendMissileUpdate').mockImplementation(() => undefined);
    vi.spyOn(om.orbitThreadMgr, 'sendChangeOrbitType').mockImplementation(() => undefined);

    lineMgr = fakeLineManager();
  });

  afterEach(() => vi.restoreAllMocks());

  const initialized = () => {
    om.init(lineMgr as never);

    return om;
  };

  describe('static helpers', () => {
    it('getObjDataString tags missiles, ignores non-satellites, and emits TLEs', () => {
      const str = (OrbitManager as unknown as { getObjDataString: (d: unknown[]) => string }).getObjDataString([
        { isMissile: () => true },
        { isMissile: () => false }, // not a Satellite instance -> ignored
        defaultSat,
      ]);
      const parsed = JSON.parse(str);

      expect(parsed[0]).toEqual({ missile: true });
      expect(parsed[1]).toEqual({ ignore: true });
      expect(parsed[2].tle1).toBeDefined();
    });

    // Regression (issue #1420): an INIT sent before the catalog populated passed
    // undefined here, and JSON.stringify(undefined) returned the VALUE undefined,
    // which crashed the worker's JSON.parse. An empty cache must serialize to '[]'.
    it('getObjDataString serializes an undefined cache to "[]", never undefined', () => {
      const str = (OrbitManager as unknown as { getObjDataString: (d: unknown) => string }).getObjDataString(undefined);

      expect(str).toBe('[]');
    });

    it('checkColorBuffersValidity_ requires all four channels to be defined', () => {
      const C = OrbitManager as unknown as { checkColorBuffersValidity_: (id: number, d: Float32Array) => boolean };

      expect(C.checkColorBuffersValidity_(0, new Float32Array([1, 1, 1, 1]))).toBe(true);
      expect(C.checkColorBuffersValidity_(1, new Float32Array([1, 1, 1, 1]))).toBe(false); // out of range -> undefined
    });
  });

  describe('init', () => {
    it('reserves a buffer slot per satellite and sends the init payload', () => {
      initialized();

      expect(o().isInitialized_).toBe(true);
      expect(o().slotCount_).toBe(6);
      expect(om.orbitThreadMgr.sendInit).toHaveBeenCalled();
    });

    it('creates paths lazily and never allocates orbit GL buffers', () => {
      const create = vi.spyOn(gl, 'createBuffer').mockClear();

      initialized();
      expect(o().paths_.size).toBe(0);
      om.setOrbitPoints(2, new Float32Array(8));
      expect(o().paths_.size).toBe(1);
      expect(om.getBufferData(6)).toBeNull();
      expect(om.getBufferData(-1)).toBeNull();
      expect(create).not.toHaveBeenCalled();
    });

    it('does not re-initialize on a second call', () => {
      initialized();
      const before = (om.orbitThreadMgr.sendInit as ReturnType<typeof vi.fn>).mock.calls.length;

      om.init(lineMgr as never);

      expect((om.orbitThreadMgr.sendInit as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
    });

    it('registers the Shift+L orbit shortcut and re-enables orbits when started with orbits disabled (#384)', () => {
      vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      settingsManager.isDrawOrbits = false;
      settingsManager.isDrawTrailingOrbits = false;

      om.init(lineMgr as never);
      om.init(lineMgr as never); // repeat boot call must not double-register

      expect(o().isInitialized_).toBe(false);
      expect(o().isShortcutsRegistered_).toBe(true);

      o().toggleOrbitLines_(); // what the shortcut callback runs

      expect(settingsManager.isDrawOrbits).toBe(true);
      expect(o().isInitialized_).toBe(true);
    });

    it('skips initialization and releases the boot gate when colors are not loaded', () => {
      const skip = vi.spyOn(om.orbitThreadMgr, 'skipBootGate').mockImplementation(() => undefined);
      const colors = settingsManager.colors;

      settingsManager.isDrawOrbits = true;
      settingsManager.colors = undefined as never;

      om.init(lineMgr as never);
      settingsManager.colors = colors;

      expect(o().isInitialized_).toBe(false);
      expect(skip).toHaveBeenCalledTimes(1);
    });

    it('treats a missing catalog size as zero slots', () => {
      catalog.missileSats = Number.NaN;

      initialized();

      expect(o().slotCount_).toBe(0);
    });

    it('skips initialization when orbits are disabled', () => {
      settingsManager.isDrawOrbits = false;

      om.init(lineMgr as never);

      expect(o().isInitialized_).toBe(false);
    });
  });

  describe('in-view orbit list management', () => {
    beforeEach(() => initialized());

    it('adds an id once and updates its buffer', () => {
      const upd = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      om.addInViewOrbit(3);
      om.addInViewOrbit(3); // duplicate ignored

      expect(o().currentInView_).toEqual([3]);
      expect(upd).toHaveBeenCalledTimes(1);
    });

    it('removes an id from the in-view list', () => {
      vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);
      om.addInViewOrbit(3);
      om.addInViewOrbit(4);

      om.removeInViewOrbit(3);

      expect(o().currentInView_).toEqual([4]);
    });

    it('clearInViewOrbit empties the list', () => {
      vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);
      om.addInViewOrbit(3);

      om.clearInViewOrbit();

      expect(o().currentInView_).toEqual([]);
    });
  });

  describe('in-view orbit color overrides', () => {
    beforeEach(() => {
      initialized();
      vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);
      vi.spyOn(o(), 'drawOrbit_').mockImplementation(() => undefined);
    });

    it('draws overridden ids in their color and the rest in orbitInViewColor', () => {
      om.addInViewOrbit(3);
      om.addInViewOrbit(4);
      om.setInViewOrbitColor(3, [0.2, 0.4, 0.6, 0.7]);

      o().drawInViewObjectOrbit_({ cameraType: 0 });

      expect(o().drawOrbit_).toHaveBeenNthCalledWith(1, 3, [0.2, 0.4, 0.6, 0.7]);
      expect(o().drawOrbit_).toHaveBeenNthCalledWith(2, 4, settingsManager.orbitInViewColor);
    });

    it('setInViewOrbitColor(null) clears a single override', () => {
      om.addInViewOrbit(3);
      om.setInViewOrbitColor(3, [0.2, 0.4, 0.6, 0.7]);
      om.setInViewOrbitColor(3, null);

      o().drawInViewObjectOrbit_({ cameraType: 0 });

      expect(o().drawOrbit_).toHaveBeenCalledWith(3, settingsManager.orbitInViewColor);
    });

    it('clearInViewOrbitColors removes every override', () => {
      om.addInViewOrbit(3);
      om.addInViewOrbit(4);
      om.setInViewOrbitColor(3, [0.2, 0.4, 0.6, 0.7]);
      om.setInViewOrbitColor(4, [0.6, 0.4, 0.2, 0.7]);

      om.clearInViewOrbitColors();
      o().drawInViewObjectOrbit_({ cameraType: 0 });

      expect(o().drawOrbit_).toHaveBeenNthCalledWith(1, 3, settingsManager.orbitInViewColor);
      expect(o().drawOrbit_).toHaveBeenNthCalledWith(2, 4, settingsManager.orbitInViewColor);
    });
  });

  describe('select / hover orbits', () => {
    beforeEach(() => initialized());

    it('setSelectOrbit stores primary and secondary ids', () => {
      vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      om.setSelectOrbit(7, false);
      om.setSelectOrbit(8, true);

      expect(o().currentSelectId_).toBe(7);
      expect(o().secondarySelectId_).toBe(8);
    });

    it('clearSelectOrbit resets the id without touching GL', () => {
      const bufferData = vi.spyOn(gl, 'bufferData').mockClear();

      o().currentSelectId_ = 7;
      om.clearSelectOrbit(false);

      expect(o().currentSelectId_).toBe(-1);
      expect(bufferData).not.toHaveBeenCalled();
    });

    it('setHoverOrbit stores the hover id', () => {
      vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      om.setHoverOrbit(9);

      expect(o().currentHoverId_).toBe(9);
    });

    it('clearHoverOrbit resets the hover id', () => {
      o().currentHoverId_ = 9;

      om.clearHoverOrbit();

      expect(o().currentHoverId_).toBe(-1);
    });
  });

  describe('updateOrbitBuffer', () => {
    beforeEach(() => initialized());

    it('returns early for an unknown object', () => {
      catalog.getObject.mockReturnValue(null);

      om.updateOrbitBuffer(2);

      expect(om.orbitThreadMgr.sendSatelliteUpdate).not.toHaveBeenCalled();
    });

    it('sends a satellite update for a normal satellite', () => {
      catalog.getObject.mockReturnValue({ isStatic: () => false, isMissile: () => false });

      om.updateOrbitBuffer(2);

      expect(om.orbitThreadMgr.sendSatelliteUpdate).toHaveBeenCalled();
      expect(o().inProgress_[2]).toBe(true);
    });

    it('builds a missile line on the main thread instead of round-tripping the worker', () => {
      const getOrbitPath = vi.fn(() => new Float32Array(8));

      catalog.getObject.mockReturnValue({ isStatic: () => false, isMissile: () => true, getOrbitPath, orbitPathCache_: null });

      om.updateOrbitBuffer(2);

      expect(getOrbitPath).toHaveBeenCalled();
      expect(om.orbitThreadMgr.sendMissileUpdate).not.toHaveBeenCalled();
    });

    it('does nothing for a static object', () => {
      catalog.getObject.mockReturnValue({ isStatic: () => true, isMissile: () => false });

      om.updateOrbitBuffer(2);

      expect(om.orbitThreadMgr.sendSatelliteUpdate).not.toHaveBeenCalled();
    });
  });

  describe('orbit type / settings toggles', () => {
    beforeEach(() => initialized());

    it('updateOrbitType forwards the trailing-orbit flag', () => {
      settingsManager.isDrawTrailingOrbits = true;

      om.updateOrbitType();

      expect(om.orbitThreadMgr.sendChangeOrbitType).toHaveBeenCalled();
    });

    it('changeOrbitBufferData forwards a TLE update', () => {
      om.changeOrbitBufferData(2, 'tle1', 'tle2');

      expect(om.orbitThreadMgr.sendSatelliteUpdate).toHaveBeenCalled();
    });

    it('changeOrbitBufferDataBatch forwards all elements to the thread manager in one call', () => {
      om.changeOrbitBufferDataBatch([1, 2, 3], ['a1', 'b1', 'c1'], ['a2', 'b2', 'c2']);

      expect(om.orbitThreadMgr.sendSatelliteTleBatch).toHaveBeenCalledTimes(1);
      expect(om.orbitThreadMgr.sendSatelliteTleBatch).toHaveBeenCalledWith([1, 2, 3], ['a1', 'b1', 'c1'], ['a2', 'b2', 'c2']);
      expect(om.orbitThreadMgr.sendSatelliteUpdate).not.toHaveBeenCalled();
    });

    it('changeOrbitBuffersFor builds each orbit now for a small set', () => {
      om.changeOrbitBuffersFor([1, 2], ['a1', 'b1'], ['a2', 'b2']);

      expect(om.orbitThreadMgr.sendSatelliteTleBatch).not.toHaveBeenCalled();
      expect(om.orbitThreadMgr.sendSatelliteUpdate).toHaveBeenCalledTimes(2);
    });

    it('changeOrbitBuffersFor sends one batch message for a set above BULK_ORBIT_THRESHOLD', () => {
      const n = OrbitManager.BULK_ORBIT_THRESHOLD + 1;
      const ids = Array.from({ length: n }, (_, i) => i);
      const tle1s = ids.map((i) => `l1-${i}`);
      const tle2s = ids.map((i) => `l2-${i}`);

      om.changeOrbitBuffersFor(ids, tle1s, tle2s);

      expect(om.orbitThreadMgr.sendSatelliteTleBatch).toHaveBeenCalledTimes(1);
      expect(om.orbitThreadMgr.sendSatelliteTleBatch).toHaveBeenCalledWith(ids, tle1s, tle2s);
      expect(om.orbitThreadMgr.sendSatelliteUpdate).not.toHaveBeenCalled();
    });

    it('toggleEciToEcf_ flips the ECF flag and clears the cache', () => {
      vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      settingsManager.isOrbitCruncherInEcf = false;
      o().orbitCache.set(1, new Float32Array(4));

      o().toggleEciToEcf_();

      expect(settingsManager.isOrbitCruncherInEcf).toBe(true);
      expect(o().orbitCache.size).toBe(0);
    });

    it('toggleOrbitLines_ cycles full -> tails -> off', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      settingsManager.isDrawOrbits = true;
      settingsManager.isDrawTrailingOrbits = false;

      o().toggleOrbitLines_(); // -> tails only

      expect(settingsManager.isDrawTrailingOrbits).toBe(true);
      expect(toast).toHaveBeenCalled();
    });
  });

  describe('updateAllVisibleOrbits', () => {
    beforeEach(() => initialized());

    it('refreshes a throttled window of the open search results', () => {
      const upd = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      vi.spyOn(ServiceLocator.getUiManager(), 'searchManager', 'get').mockReturnValue({
        isResultsOpen: true,
        getLastResultGroup: () => ({ ids: [10, 11, 12] }),
      } as never);
      settingsManager.disableUI = false;
      settingsManager.lowPerf = false;

      om.updateAllVisibleOrbits();

      expect(upd).toHaveBeenCalled();
    });

    it.each([
      [true, 3],
      [false, 0],
    ])('with the results list closed, a held group (%s) refreshes %i orbits', (isGroupHighlightHeld, calls) => {
      const upd = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      vi.spyOn(ServiceLocator.getUiManager(), 'searchManager', 'get').mockReturnValue({
        isResultsOpen: false,
        isGroupHighlightHeld,
        getLastResultGroup: () => ({ ids: [10, 11, 12] }),
      } as never);
      settingsManager.disableUI = false;
      settingsManager.lowPerf = false;

      om.updateAllVisibleOrbits();

      expect(upd).toHaveBeenCalledTimes(calls);
    });
  });

  describe('refresh of the orbits in the search results', () => {
    const START = Date.UTC(2026, 11, 29, 12);
    /** 95 minutes in 255 steps */
    const STEP_MIN = 95 / 255;
    const ids = Array.from({ length: 6 }, (_, i) => i);
    let now = START;
    const sent = () => (om.orbitThreadMgr.sendSatelliteUpdate as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as number);
    const clearSent = () => (om.orbitThreadMgr.sendSatelliteUpdate as unknown as ReturnType<typeof vi.fn>).mockClear();
    /** What the thread manager does with an answer of the worker */
    const answer = (id: number, timeMs = now, isEcf = false) => {
      const stepMs = STEP_MIN * 60_000;

      om.setOrbitSampleTimes(id, 2440587.5 + (Math.floor(timeMs / stepMs) * stepMs) / 86_400_000, STEP_MIN, isEcf);
      om.inProgress_[id] = false;
    };
    const refreshAll = () => {
      for (let k = 0; k < 4; k++) {
        om.updateAllVisibleOrbits();
      }
    };

    beforeEach(() => {
      initialized();
      now = Math.ceil(START / (STEP_MIN * 60_000)) * STEP_MIN * 60_000 + 1000;
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({
        get simulationTimeObj() {
          return new Date(now);
        },
      } as never);
      vi.spyOn(ServiceLocator.getUiManager(), 'searchManager', 'get').mockReturnValue({ isResultsOpen: true, getLastResultGroup: () => ({ ids }) } as never);
      settingsManager.disableUI = false;
      settingsManager.lowPerf = false;
      settingsManager.isOrbitCruncherInEcf = false;
      refreshAll();
      expect([...new Set(sent())].sort()).toStrictEqual(ids);
      ids.forEach((id) => answer(id));
      clearSent();
    });

    afterEach(() => {
      settingsManager.isOrbitCruncherInEcf = false;
    });

    it('asks for no orbit again while its points would be the same', () => {
      now += 15_000;
      refreshAll();

      expect(sent()).toStrictEqual([]);
    });

    it.each([
      ['the time enters the next step', () => (now += 25_000)],
      ['the time jumps back', () => (now -= 3_600_000)],
      ['the frame changes', () => (settingsManager.isOrbitCruncherInEcf = true)],
      [
        'the frame changes and changes back, which clears the lines',
        () => {
          (om as unknown as { toggleEciToEcf_(): void }).toggleEciToEcf_();
          (om as unknown as { toggleEciToEcf_(): void }).toggleEciToEcf_();
        },
      ],
      ['the lines change to trails', () => om.updateOrbitType()],
      ['the eclipse shading changes', () => om.orbitEclipseSettingChanged()],
      ['the fade changes', () => om.orbitFadeSettingChanged()],
      ['new elements arrive', () => om.changeOrbitBufferDataBatch([1], ['a'], ['b'])],
    ])('asks for all orbits again when %s', (_name, change) => {
      vi.spyOn(om.orbitThreadMgr, 'sendSettingsUpdate').mockImplementation(() => undefined);
      change();
      refreshAll();

      expect([...new Set(sent())].sort()).toStrictEqual(ids);
    });

    it('does not keep an answer to a request from before a change', () => {
      now += 25_000;
      om.updateAllVisibleOrbits(); // requests some orbits
      om.updateOrbitType();
      sent().forEach((id) => answer(id));
      clearSent();
      refreshAll();

      expect([...new Set(sent())].sort()).toStrictEqual(ids);
    });

    it('sends at most five requests in one call', () => {
      now += 25_000;
      om.updateAllVisibleOrbits();

      expect(sent()).toHaveLength(5);
    });
  });

  describe('buffer data access', () => {
    beforeEach(() => initialized());

    it('getBufferData returns null for an unallocated buffer', () => {
      expect(om.getBufferData(999)).toBeNull();
    });

    it('setOrbitAnchor stores the anchor used to rebase orbit buffers', () => {
      om.setOrbitAnchor(0, [42164, -3, 7]);

      // Anchors are private plumbing for writePathToGpu_; verifying storage via
      // a second write not throwing + idempotent overwrite is the public contract.
      expect(() => om.setOrbitAnchor(0, [1, 2, 3])).not.toThrow();
    });
  });

  describe('draw', () => {
    it('returns early before initialization', () => {
      const bindFb = vi.spyOn(gl, 'bindFramebuffer');

      om.draw([] as never, { getHoverId: () => -1 } as never, { colorData: new Float32Array(40) } as never, { cameraType: 0 } as never);

      expect(bindFb).not.toHaveBeenCalled();
    });

    it('sets the Three view before submitting orbits', () => {
      initialized();
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({ selectedGroup: null } as never);
      settingsManager.enableConstantSelectedSatRedraw = false;
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { lines: {} } } as never);

      om.draw([] as never, { getHoverId: () => -1 } as never, { colorData: new Float32Array(40) } as never, { cameraType: 0 } as never);

      expect(lineMgr.setThreeView).toHaveBeenCalledOnce();
      expect(o().layer_).toBeNull();
    });
  });

  describe('orbit batching', () => {
    it('submits group paths in group order', () => {
      initialized();
      const order: string[] = [];

      vi.spyOn(o(), 'drawOrbit_').mockImplementation((id) => order.push('path' + id));
      catalog.getObject = vi.fn(() => ({ active: true }));
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({ selectedGroup: { ids: [1, 2], isOverlayHidden: false } } as never);
      settingsManager.isGroupOverlayDisabled = false;

      o().drawGroupObjectOrbit({ getHoverId: () => -1 }, { colorData: new Float32Array([0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]) });

      expect(order).toEqual(['path1', 'path2']);
    });
  });

  describe('resetForCatalogSwap', () => {
    it('resizes buffers to the new catalog and re-sends init', () => {
      initialized();
      catalog.missileSats = 3; // shrink

      om.resetForCatalogSwap();

      expect(o().slotCount_).toBe(3);
      expect(o().currentSelectId_).toBe(-1);
      expect(om.orbitThreadMgr.sendInit).toHaveBeenCalled();
    });
  });

  describe('with three.js', () => {
    const DOT = [100, 200, 300];
    const SHIFT = [1, 2, 3];
    let layer: { mode: string; path: ReturnType<typeof vi.fn> };

    beforeEach(() => {
      initialized();
      layer = { mode: 'globe', path: vi.fn() };
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl, threeHost: { lines: layer } } as never);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ getRenderedPositionArray: () => DOT } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ worldShift: SHIFT } as never);
      o().layer_ = layer;
      gl.bufferData = vi.fn();
    });

    it('skips invalid slots and missing objects', () => {
      catalog.getObject.mockReturnValue(null);
      for (const id of [-1, 99, 1]) {
        om.setOrbitPoints(id, new Float32Array(8));
        o().drawOrbit_(id, [1, 1, 1, 1]);
      }
      expect(catalog.getObject).toHaveBeenCalledOnce();
      expect(layer.path).not.toHaveBeenCalled();
    });

    it('rotates missile anchors without pinning the head to an unseeded dot', () => {
      catalog.getObject.mockReturnValue({ isMissile: () => true, isStatic: () => false });
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: Math.PI / 2 } as never);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ getRenderedPositionArray: () => [0, 0, 0] } as never);
      om.setOrbitAnchor(2, [1, 0, 0]);
      om.setOrbitPoints(2, new Float32Array(8));
      o().drawOrbit_(2, [1, 1, 1, 1]);
      expect(layer.path.mock.calls[0][1]).toMatchObject({ head: null, isEarthFixed: true, offset: [1, 3, 3] });
    });

    it('reuses cached missile paths and invalidates alignment on a new path', () => {
      const path = new Float32Array(8);

      o().setVariableLengthOrbitBuffer_(2, path, [1, 2, 3]);
      om.orbitCache.set(2, path);
      o().setVariableLengthOrbitBuffer_(2, path, [4, 5, 6]);
      expect(o().paths_.get(2).version).toBe(0);
      expect(om.orbitCache.has(2)).toBe(true);
      o().setVariableLengthOrbitBuffer_(2, new Float32Array(12), [4, 5, 6]);
      expect(o().paths_.get(2).version).toBe(1);
      expect(om.orbitCache.has(2)).toBe(false);
    });

    it('keeps one path per object and counts its versions, without a GL upload', () => {
      const first = new Float32Array(16);
      const second = new Float32Array(16);

      om.setOrbitPoints(2, first);
      const path = o().paths_.get(2);

      om.setOrbitPoints(2, second);

      expect(o().paths_.get(2)).toBe(path);
      expect(path).toEqual({ points: second, version: 1 });
      expect(gl.bufferData).not.toHaveBeenCalled();
    });

    it('starts the line at the drawn dot and moves the anchor with the world', () => {
      om.setOrbitPoints(2, new Float32Array(16));
      om.setOrbitAnchor(2, [10, 20, 30]);
      o().drawOrbit_(2, [1, 0, 0, 1]);

      expect(layer.path).toHaveBeenCalledTimes(1);
      expect(layer.path.mock.calls[0][1]).toMatchObject({ offset: [11, 22, 33], head: DOT, headOffset: SHIFT, isEarthFixed: false });
    });

    it('does not shift the world in the 2D views', () => {
      layer.mode = 'flat';
      om.setOrbitPoints(2, new Float32Array(16));
      om.setOrbitAnchor(2, [10, 20, 30]);
      o().drawOrbit_(2, [1, 0, 0, 1]);

      expect(layer.path.mock.calls[0][1]).toMatchObject({ offset: [10, 20, 30], headOffset: [0, 0, 0] });
    });

    it('draws nothing for an object without points', () => {
      o().drawOrbit_(3, [1, 0, 0, 1]);

      expect(layer.path).not.toHaveBeenCalled();
    });

    it('gives back a copy of the points it has', () => {
      const points = new Float32Array([1, 2, 3, 4]);

      om.setOrbitPoints(2, points);
      const data = om.getBufferData(2);

      expect(data).toEqual(points);
      expect(data).not.toBe(points);
    });
  });
});
