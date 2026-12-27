import { Pickable } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setDockedVehicles } from '@app/engine/data/docked-vehicles';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { Planet } from '@app/engine/objects/planet';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import * as waitForCruncherModule from '@app/engine/utils/waitForCruncher';
import { BaseObject, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/*
 * Branch coverage for the filter predicates, the solar-system-scale hide rule,
 * FOV fade overlay, GPU upload gating and the color-worker forwarding helpers.
 */
describe('ColorSchemeManager gates W7', () => {
  let csm: ColorSchemeManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let csmAny: any;

  const sat = (props: Partial<Satellite>): BaseObject => Object.assign(Object.create(Satellite.prototype) as Satellite, { id: 0, ...props }) as BaseObject;

  beforeEach(() => {
    setupStandardEnvironment();
    csm = new ColorSchemeManager();
    csm.init(ServiceLocator.getRenderer());
    csmAny = csm;
  });

  afterEach(() => {
    setDockedVehicles(new Map());
    vi.restoreAllMocks();
  });

  describe('calcColorBufsNextCruncher', () => {
    it('waits for the cruncher with retry settings and recolors in the callback', () => {
      const spy = vi.spyOn(waitForCruncherModule, 'waitForCruncher').mockImplementation(() => undefined);
      const recolor = vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);

      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm);

      csm.calcColorBufsNextCruncher();

      expect(spy).toHaveBeenCalledTimes(1);
      const params = spy.mock.calls[0][0];

      expect(params.skipNumber).toBe(2);
      expect(params.maxRetries).toBe(5);
      expect(params.isRunCbOnFailure).toBe(true);
      expect(params.validationFunc({ satInView: [1] } as never)).toBe(true);
      expect(params.validationFunc({ satInView: [] } as never)).toBe(false);
      expect(params.validationFunc({} as never)).toBe(false);

      params.cb({} as never);
      expect(recolor).toHaveBeenCalledTimes(1);
    });
  });

  describe('isInView', () => {
    it('is true only when the object is in view and the scheme draws in-FOV', () => {
      ServiceLocator.getDotsManager().inViewData = new Int8Array([0, 1]);
      csm.currentColorScheme = { objectTypeFlags: { inFOV: true } } as never;
      expect(csm.isInView({ id: 1 } as BaseObject)).toBe(true);
      expect(csm.isInView({ id: 0 } as BaseObject)).toBe(false);

      csm.currentColorScheme = { objectTypeFlags: { inFOV: false } } as never;
      expect(csm.isInView({ id: 1 } as BaseObject)).toBe(false);
    });
  });

  describe('payload filters', () => {
    it('isOperationalPayloadOff matches only operational payloads when the filter is off', () => {
      settingsManager.filter = { operationalPayloads: false } as never;
      expect(csm.isOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.OPERATIONAL }))).toBe(true);
      expect(csm.isOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.NONOPERATIONAL }))).toBe(false);
      expect(csm.isOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.UNKNOWN }))).toBe(false);
      expect(csm.isOperationalPayloadOff(sat({ type: SpaceObjectType.DEBRIS, status: PayloadStatus.OPERATIONAL }))).toBe(false);
      settingsManager.filter = { operationalPayloads: true } as never;
      expect(csm.isOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.OPERATIONAL }))).toBe(false);
    });

    it('isNonOperationalPayloadOff matches non-operational and unknown payloads when the filter is off', () => {
      settingsManager.filter = { nonOperationalPayloads: false } as never;
      expect(csm.isNonOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.NONOPERATIONAL }))).toBe(true);
      expect(csm.isNonOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.UNKNOWN }))).toBe(true);
      expect(csm.isNonOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.OPERATIONAL }))).toBe(false);
      expect(csm.isNonOperationalPayloadOff(sat({ type: SpaceObjectType.ROCKET_BODY, status: PayloadStatus.NONOPERATIONAL }))).toBe(false);
      settingsManager.filter = { nonOperationalPayloads: true } as never;
      expect(csm.isNonOperationalPayloadOff(sat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.NONOPERATIONAL }))).toBe(false);
    });
  });

  describe('orbit regime filters', () => {
    it('isLeoSatOff covers the 400 to 6000 km apogee band', () => {
      settingsManager.filter = { lEOSatellites: false } as never;
      expect(csm.isLeoSatOff(sat({ apogee: 800 }))).toBe(true);
      expect(csm.isLeoSatOff(sat({ apogee: 400 }))).toBe(true);
      expect(csm.isLeoSatOff(sat({ apogee: 399 }))).toBe(false);
      expect(csm.isLeoSatOff(sat({ apogee: 6000 }))).toBe(false);
      settingsManager.filter = { lEOSatellites: true } as never;
      expect(csm.isLeoSatOff(sat({ apogee: 800 }))).toBe(false);
    });

    it('isMeoSatOff needs low eccentricity and an apogee in 6000 to 34786 km', () => {
      settingsManager.filter = { mEOSatellites: false } as never;
      expect(csm.isMeoSatOff(sat({ eccentricity: 0.01, apogee: 20000 }))).toBe(true);
      expect(csm.isMeoSatOff(sat({ eccentricity: 0.5, apogee: 20000 }))).toBe(false);
      expect(csm.isMeoSatOff(sat({ eccentricity: 0.01, apogee: 5000 }))).toBe(false);
      expect(csm.isMeoSatOff(sat({ eccentricity: 0.01, apogee: 34786 }))).toBe(false);
      settingsManager.filter = { mEOSatellites: true } as never;
      expect(csm.isMeoSatOff(sat({ eccentricity: 0.01, apogee: 20000 }))).toBe(false);
    });

    it('isHeoSatOff needs high eccentricity and apogee at most 39786 km', () => {
      settingsManager.filter = { hEOSatellites: false } as never;
      expect(csm.isHeoSatOff(sat({ eccentricity: 0.7, apogee: 39000 }))).toBe(true);
      expect(csm.isHeoSatOff(sat({ eccentricity: 0.05, apogee: 39000 }))).toBe(false);
      expect(csm.isHeoSatOff(sat({ eccentricity: 0.7, apogee: 40000 }))).toBe(false);
      settingsManager.filter = { hEOSatellites: true } as never;
      expect(csm.isHeoSatOff(sat({ eccentricity: 0.7, apogee: 39000 }))).toBe(false);
    });

    it('isGeoSatOff needs low eccentricity and an apogee in 34786 to 36786 km', () => {
      settingsManager.filter = { gEOSatellites: false } as never;
      expect(csm.isGeoSatOff(sat({ eccentricity: 0.001, apogee: 35800 }))).toBe(true);
      expect(csm.isGeoSatOff(sat({ eccentricity: 0.3, apogee: 35800 }))).toBe(false);
      expect(csm.isGeoSatOff(sat({ eccentricity: 0.001, apogee: 34000 }))).toBe(false);
      expect(csm.isGeoSatOff(sat({ eccentricity: 0.001, apogee: 36786 }))).toBe(false);
      settingsManager.filter = { gEOSatellites: true } as never;
      expect(csm.isGeoSatOff(sat({ eccentricity: 0.001, apogee: 35800 }))).toBe(false);
    });

    it('isXGeoSatOff matches circular above GEO or any orbit beyond 39786 km', () => {
      settingsManager.filter = { xGEOSatellites: false } as never;
      expect(csm.isXGeoSatOff(sat({ eccentricity: 0.01, apogee: 37000 }))).toBe(true);
      expect(csm.isXGeoSatOff(sat({ eccentricity: 0.9, apogee: 45000 }))).toBe(true);
      expect(csm.isXGeoSatOff(sat({ eccentricity: 0.9, apogee: 37000 }))).toBe(false);
      expect(csm.isXGeoSatOff(sat({ eccentricity: 0.01, apogee: 36000 }))).toBe(false);
      settingsManager.filter = { xGEOSatellites: true } as never;
      expect(csm.isXGeoSatOff(sat({ eccentricity: 0.01, apogee: 37000 }))).toBe(false);
    });
  });

  it('skips identical worker results but uploads color and picking changes', () => {
    const colorData = new Float32Array(8);
    const pickableData = new Int8Array(2);
    const upload = vi.spyOn(csmAny, 'sendColorBufferToGpu').mockImplementation(() => undefined);

    vi.spyOn(csmAny, 'setSelectedAndHoverBuffer_').mockImplementation(() => undefined);
    csmAny.colorBufferOneTime = true;
    csmAny.pickableBufferOneTime = true;
    csm.colorData = colorData.slice();
    csm.pickableData = pickableData.slice();
    csmAny.isColorBufferDirty_ = false;
    csmAny.colorCruncher_ = { consumeColorData: () => ({ colorData, pickableData }) };
    EventBus.getInstance().emit(EventBusEvent.onColorBufferReady);
    expect(upload).not.toHaveBeenCalled();
    colorData[7] = 1;
    EventBus.getInstance().emit(EventBusEvent.onColorBufferReady);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(1, 2);
    expect(csm.colorData[7]).toBe(1);
    csmAny.isColorBufferDirty_ = false;
    pickableData[1] = 1;
    EventBus.getInstance().emit(EventBusEvent.onColorBufferReady);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(csm.pickableData[1]).toBe(1);
    // Even identical worker data must restore direct GPU edits from hover and selection.
    ServiceLocator.getDotsManager().edits.onColorChanged(0, [1, 0, 0, 1]);
    EventBus.getInstance().emit(EventBusEvent.onColorBufferReady);
    expect(upload).toHaveBeenLastCalledWith(0, 2);
    expect(csmAny.isColorBufferDirty_).toBe(true);
  });

  describe('hideDockedDots_', () => {
    it('blanks docked ids that fit in the buffer and leaves the rest', () => {
      csm.colorData = new Float32Array(8).fill(1);
      csm.pickableData = new Int8Array([1, 1]);
      setDockedVehicles(
        new Map([
          [1, 'ISS'],
          [5, 'ISS'],
        ])
      );

      csmAny.hideDockedDots_(csm.colorData, csm.pickableData);

      expect(Array.from(csm.colorData)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
      expect(csm.pickableData[1]).toBe(Pickable.No);
      expect(csm.pickableData[0]).toBe(1);
    });
  });

  describe('getColorIfHiddenAtSolarSystemScale_', () => {
    const planet = Object.create(Planet.prototype) as Planet;
    const mk = (extra: Record<string, unknown>) => ({ isStar: () => false, ...extra }) as unknown as BaseObject;

    it('returns null at Earth-scale zoom', () => {
      settingsManager.maxZoomDistance = 1e6;
      expect(csmAny.getColorIfHiddenAtSolarSystemScale_(mk({}))).toBeNull();
    });

    it('hides ordinary objects at solar-system scale', () => {
      settingsManager.maxZoomDistance = 1e9;
      const res = csmAny.getColorIfHiddenAtSolarSystemScale_(mk({}));

      expect(res.pickable).toBe(Pickable.No);
      expect(res.color).toBe(csm.colorTheme.deselected);
    });

    it('exempts planets, OEM and KeepTrack sources and stars', () => {
      settingsManager.maxZoomDistance = 1e9;
      expect(csmAny.getColorIfHiddenAtSolarSystemScale_(planet)).toBeNull();
      expect(csmAny.getColorIfHiddenAtSolarSystemScale_(mk({ source: 'OEM Import' }))).toBeNull();
      expect(csmAny.getColorIfHiddenAtSolarSystemScale_(mk({ source: 'KeepTrack' }))).toBeNull();
      expect(csmAny.getColorIfHiddenAtSolarSystemScale_(mk({ isStar: () => true }))).toBeNull();
    });
  });

  describe('calculateParams_', () => {
    it('returns zeroed defaults without a scheme', () => {
      csm.currentColorScheme = undefined as never;
      expect(csmAny.calculateParams_()).toEqual({
        year: 0,
        jday: 0,
        orbitDensity: [],
        orbitDensityMax: 0,
        orbitalPlaneDensity: [],
        orbitalPlaneDensityMax: 0,
      });
    });

    it('returns defaults when the scheme reports no params', () => {
      csm.currentColorScheme = { calculateParams: () => null } as never;
      expect(csmAny.calculateParams_().year).toBe(0);
    });

    it('copies every provided field from the scheme', () => {
      csm.currentColorScheme = {
        calculateParams: () => ({
          year: 2026,
          jday: 12,
          orbitDensity: [{ a: 1 }],
          orbitDensityMax: 7,
          orbitalPlaneDensity: [[1, 2]],
          orbitalPlaneDensityMax: 9,
        }),
      } as never;
      expect(csmAny.calculateParams_()).toEqual({
        year: 2026,
        jday: 12,
        orbitDensity: [{ a: 1 }],
        orbitDensityMax: 7,
        orbitalPlaneDensity: [[1, 2]],
        orbitalPlaneDensityMax: 9,
      });
    });

    it('keeps defaults for fields the scheme leaves undefined', () => {
      csm.currentColorScheme = { calculateParams: () => ({ year: 2000 }) } as never;
      const p = csmAny.calculateParams_();

      expect(p.year).toBe(2000);
      expect(p.jday).toBe(0);
      expect(p.orbitDensity).toEqual([]);
      expect(p.orbitalPlaneDensityMax).toBe(0);
    });
  });

  describe('setFovFadeAlpha', () => {
    beforeEach(() => {
      vi.spyOn(csmAny, 'setSelectedAndHoverBuffer_').mockImplementation(() => undefined);
      vi.spyOn(csmAny, 'sendColorBufferToGpu').mockImplementation(() => undefined);
    });

    it('only stores the overlay when there is no color data', () => {
      csm.colorData = new Float32Array(0);
      csm.setFovFadeAlpha(new Float32Array([0.5]));
      expect(csmAny.fovFadeAlpha_).toHaveLength(1);
      expect(csmAny.sendColorBufferToGpu).not.toHaveBeenCalled();
    });

    it('snapshots clean data on first enable and multiplies alpha', () => {
      csm.colorData = new Float32Array([1, 1, 1, 1, 1, 1, 1, 0.5]);
      csm.setFovFadeAlpha(new Float32Array([0.5, 0.25]));

      expect(Array.from(csmAny.cleanColorData_)).toEqual([1, 1, 1, 1, 1, 1, 1, 0.5]);
      expect(csm.colorData[3]).toBeCloseTo(0.5);
      expect(csm.colorData[7]).toBeCloseTo(0.125);
      expect(csmAny.sendColorBufferToGpu).toHaveBeenCalledTimes(1);
    });

    it('restores the clean snapshot before reapplying so fades do not compound', () => {
      csm.colorData = new Float32Array([1, 1, 1, 1]);
      csm.setFovFadeAlpha(new Float32Array([0.5]));
      csm.setFovFadeAlpha(new Float32Array([0.5]));

      expect(csm.colorData[3]).toBeCloseTo(0.5);
    });

    it('clearing the overlay restores colors and drops the snapshot', () => {
      csm.colorData = new Float32Array([1, 1, 1, 1]);
      csm.setFovFadeAlpha(new Float32Array([0.5]));
      csm.setFovFadeAlpha(null);

      expect(csm.colorData[3]).toBe(1);
      expect(csmAny.cleanColorData_).toBeNull();
      expect(csmAny.isColorBufferDirty_).toBe(true);
    });
  });

  describe('sendColorBufferToGpu', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let gl: any;

    beforeEach(() => {
      gl = {
        ARRAY_BUFFER: 1,
        DYNAMIC_DRAW: 2,
        bindBuffer: vi.fn(),
        bufferData: vi.fn(),
        bufferSubData: vi.fn(),
      };
      csmAny.gl_ = gl;
      csm.colorData = new Float32Array(4);
      csm.pickableData = new Int8Array(1);
    });

    it('keeps pending worker colors dirty while GPU resources are invalid', () => {
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ isContextLost: true } as never);
      csmAny.isColorBufferDirty_ = true;
      csmAny.sendColorBufferToGpu();
      expect(gl.bindBuffer).not.toHaveBeenCalled();
      expect(csmAny.isColorBufferDirty_).toBe(true);
    });

    it('skips the upload when clean and both buffers are allocated', () => {
      csmAny.isColorBufferDirty_ = false;
      csm.colorBufferOneTime = true;
      csm.pickableBufferOneTime = true;

      csmAny.sendColorBufferToGpu();

      expect(gl.bindBuffer).not.toHaveBeenCalled();
    });

    it('allocates both buffers with bufferData on the first upload', () => {
      csm.colorBufferOneTime = false;
      csm.pickableBufferOneTime = false;
      const gen = csm.pickableUploadGeneration;

      csmAny.sendColorBufferToGpu();

      expect(gl.bufferData).toHaveBeenCalledTimes(2);
      expect(gl.bufferSubData).not.toHaveBeenCalled();
      expect(csm.colorBufferOneTime).toBe(true);
      expect(csm.pickableBufferOneTime).toBe(true);
      expect(csm.pickableUploadGeneration).toBe(gen + 1);
      expect(csmAny.isColorBufferDirty_).toBe(false);
    });

    it('uploads only the recolored dots with byte offsets for both buffers', () => {
      csm.colorData = Float32Array.from({ length: 40 }, (_, i) => i);
      csm.pickableData = Int8Array.from({ length: 10 }, (_, i) => i);
      csmAny.sendColorBufferToGpu();
      const generation = csm.pickableUploadGeneration;

      csmAny.sendColorBufferToGpu(3, 6);

      expect(gl.bufferSubData.mock.calls).toEqual([
        [gl.ARRAY_BUFFER, 48, csm.colorData.subarray(12, 24)],
        [gl.ARRAY_BUFFER, 3, csm.pickableData.subarray(3, 6)],
      ]);
      expect(csm.pickableUploadGeneration).toBe(generation + 1);
    });

    it('preserves changes outside the recolor window and refreshes both buffers after context loss', () => {
      csm.colorData = new Float32Array(40);
      csm.pickableData = new Int8Array(10);
      csmAny.sendColorBufferToGpu();
      const renderer = { isContextLost: true };

      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(renderer as never);
      csmAny.sendColorBufferToGpu(3, 6);
      expect(gl.bufferSubData).not.toHaveBeenCalled();
      renderer.isContextLost = false;
      csmAny.sendColorBufferToGpu(6, 9);
      expect(gl.bufferSubData.mock.calls).toEqual([
        [gl.ARRAY_BUFFER, 0, csm.colorData],
        [gl.ARRAY_BUFFER, 0, csm.pickableData],
      ]);
    });

    it('uses bufferSubData once the buffers exist and the data is dirty', () => {
      csmAny.isColorBufferDirty_ = true;
      csm.colorBufferOneTime = true;
      csm.pickableBufferOneTime = true;

      csmAny.sendColorBufferToGpu();

      expect(gl.bufferSubData).toHaveBeenCalledTimes(2);
      expect(gl.bufferData).not.toHaveBeenCalled();
    });
  });

  describe('applyObjectColorOverrides_', () => {
    beforeEach(() => {
      csm.colorData = new Float32Array(8);
    });

    it('does nothing without overrides', () => {
      csmAny.isColorBufferDirty_ = false;
      csmAny.applyObjectColorOverrides_();
      expect(csmAny.isColorBufferDirty_).toBe(false);
    });

    it('writes new colors, skips out-of-range ids and marks the buffer dirty', () => {
      csmAny.objectColorOverrides_ = new Map([
        [1, [0.1, 0.2, 0.3, 0.4]],
        [-1, [1, 1, 1, 1]],
        [2, [1, 1, 1, 1]],
      ]);
      csmAny.isColorBufferDirty_ = false;

      csmAny.applyObjectColorOverrides_();

      expect(csm.colorData[4]).toBeCloseTo(0.1);
      expect(csm.colorData[7]).toBeCloseTo(0.4);
      expect(csm.colorData.length).toBe(8);
      expect(csmAny.isColorBufferDirty_).toBe(true);
    });

    it.each([0, 1, 2, 3])('detects a difference in channel %i alone', (channel) => {
      const color = [0, 0, 0, 0];

      color[channel] = 0.5;
      csmAny.objectColorOverrides_ = new Map([[0, color]]);
      csmAny.isColorBufferDirty_ = false;

      csmAny.applyObjectColorOverrides_();

      expect(csm.colorData[channel]).toBe(0.5);
      expect(csmAny.isColorBufferDirty_).toBe(true);
    });

    it('stays clean when the buffer already matches', () => {
      csm.colorData.set([0.5, 0.5, 0.5, 0.5], 0);
      csmAny.objectColorOverrides_ = new Map([[0, [0.5, 0.5, 0.5, 0.5]]]);
      csmAny.isColorBufferDirty_ = false;

      csmAny.applyObjectColorOverrides_();

      expect(csmAny.isColorBufferDirty_).toBe(false);
    });
  });

  describe('worker forwarding', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let cruncher: any;

    beforeEach(() => {
      cruncher = { sendColorTheme: vi.fn(), sendGroupUpdate: vi.fn() };
    });

    it('forwardColorThemeToWorker_ sends nothing without a worker', () => {
      csmAny.colorCruncher_ = null;
      csmAny.forwardColorThemeToWorker_();
      expect(cruncher.sendColorTheme).not.toHaveBeenCalled();
    });

    it('forwardColorThemeToWorker_ sends array entries and lets the scheme override', () => {
      csmAny.colorCruncher_ = cruncher;
      csm.colorTheme = { a: [1, 0, 0, 1], b: 'text', c: [0, 1, 0, 1] } as never;
      csm.currentColorScheme = { colorTheme: { c: [9, 9, 9, 9], d: [0, 0, 1, 1], e: 3 } } as never;

      csmAny.forwardColorThemeToWorker_();

      expect(cruncher.sendColorTheme).toHaveBeenCalledWith({ a: [1, 0, 0, 1], c: [9, 9, 9, 9], d: [0, 0, 1, 1] });
    });

    it('forwardColorThemeToWorker_ sends only the global theme when the scheme has none', () => {
      csmAny.colorCruncher_ = cruncher;
      csm.colorTheme = { a: [1, 0, 0, 1] } as never;
      csm.currentColorScheme = {} as never;

      csmAny.forwardColorThemeToWorker_();

      expect(cruncher.sendColorTheme).toHaveBeenCalledWith({ a: [1, 0, 0, 1] });
    });

    it('forwardGroupToWorker_ sends nothing without a worker', () => {
      csmAny.colorCruncher_ = null;
      csmAny.forwardGroupToWorker_();
      expect(cruncher.sendGroupUpdate).not.toHaveBeenCalled();
    });

    it('forwardGroupToWorker_ sends the selected group ids as numbers', () => {
      csmAny.colorCruncher_ = cruncher;
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({ selectedGroup: { ids: ['3', 4] } } as never);

      csmAny.forwardGroupToWorker_();

      expect(cruncher.sendGroupUpdate).toHaveBeenCalledWith([3, 4]);
    });

    it('forwardGroupToWorker_ sends an empty list for a group without ids', () => {
      csmAny.colorCruncher_ = cruncher;
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({ selectedGroup: {} } as never);

      csmAny.forwardGroupToWorker_();

      expect(cruncher.sendGroupUpdate).toHaveBeenCalledWith([]);
    });

    it('forwardGroupToWorker_ sends null when no group is selected', () => {
      csmAny.colorCruncher_ = cruncher;
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({ selectedGroup: null } as never);

      csmAny.forwardGroupToWorker_();

      expect(cruncher.sendGroupUpdate).toHaveBeenCalledWith(null);
    });
  });
});
