/* eslint-disable dot-notation */
import { vi } from 'vitest';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { BaseObject, KilometersPerSecond, PosVel, Satellite, SpaceObjectType, TemeVec3, TleLine1, TleLine2 } from '@ootk/src/main';

/*
 * Pure accessor / bookkeeping logic in DotsManager: position lookups, the
 * spatial nearest-sat search, in-sun/in-view/velocity getters, the picking
 * color packing, and the pos/vel writer (including missile velocity smoothing).
 * GL is only touched by setupPickingBuffer, which uses the mock renderer.
 */
describe('DotsManager logic', () => {
  let dots: DotsManager;

  beforeEach(() => {
    setupStandardEnvironment();
    dots = new DotsManager();
  });

  afterEach(() => vi.restoreAllMocks());

  describe('position accessors', () => {
    beforeEach(() => {
      dots.positionData = new Float32Array([10, 20, 30, 40, 50, 60]);
    });

    it('getCurrentPosition reads the xyz triple for an index', () => {
      expect(dots.getCurrentPosition(1)).toStrictEqual({ x: 40, y: 50, z: 60 });
    });

    it('getPositionArray returns the triple as an array', () => {
      expect(dots.getPositionArray(0)).toStrictEqual([10, 20, 30]);
    });

    it('getPositionArray returns the origin when the index is out of range', () => {
      expect(dots.getPositionArray(99)).toStrictEqual([0, 0, 0]);
    });
  });

  describe('getIdFromEci (nearest-sat search)', () => {
    beforeEach(() => {
      dots.positionData = new Float32Array([1000, 0, 0, 2000, 0, 0, 3000, 0, 0]);
    });

    it('returns the id of a satellite within 1 km', () => {
      expect(dots.getIdFromEci({ x: 1000, y: 0, z: 0 })).toBe(0);
    });

    it('returns the closest candidate within the 100 km box', () => {
      expect(dots.getIdFromEci({ x: 2050, y: 0, z: 0 })).toBe(1);
    });

    it('returns null when nothing is nearby', () => {
      expect(dots.getIdFromEci({ x: 50000, y: 0, z: 0 })).toBeNull();
    });

    it('returns null when there is no position data', () => {
      dots.positionData = null as never;
      expect(dots.getIdFromEci({ x: 0, y: 0, z: 0 })).toBeNull();
    });
  });

  describe('typed-array getters', () => {
    it('return the backing array when set, else an empty array', () => {
      const inSun = new Int8Array([2, 1, 0]);

      dots.inSunData = inSun;
      expect(dots.getSatInSun()).toBe(inSun);

      dots.inViewData = null as never;
      expect(dots.getSatInView()).toHaveLength(0);
    });
  });

  describe('setupPickingBuffer', () => {
    it('packs each id into normalized RGB color components', () => {
      dots['pickingColorData'] = [];
      dots.setupPickingBuffer(2);

      // id 1 -> R=1/255; id 2 -> R=2/255; both G=B=0 (ids below 256).
      expect(dots['pickingColorData'][0]).toBeCloseTo(1 / 255, 6);
      expect(dots['pickingColorData'][1]).toBe(0);
      expect(dots['pickingColorData'][3]).toBeCloseTo(2 / 255, 6);
    });
  });

  describe('updatePosVel', () => {
    beforeEach(() => {
      dots.positionData = new Float32Array([7000, 0, 0]);
      dots.velocityData = new Float32Array([3, 4, 0]);
    });

    it('writes velocity and position onto a satellite-like object', () => {
      const obj = {
        id: 0,
        isStatic: () => false,
        velocity: { x: 0, y: 0, z: 0 } as TemeVec3<KilometersPerSecond>,
        position: { x: 0, y: 0, z: 0 } as TemeVec3,
        type: SpaceObjectType.PAYLOAD,
      } as unknown as BaseObject;

      dots.updatePosVel(obj, 0);

      const o = obj as unknown as { velocity: TemeVec3; position: TemeVec3 };

      expect(o.velocity.x).toBe(3);
      expect(o.velocity.y).toBe(4);
      expect(o.position.x).toBe(7000);
    });

    it('smooths a missile total velocity from the initial zero', () => {
      const missile = {
        id: 0,
        isStatic: () => false,
        velocity: { x: 0, y: 0, z: 0 } as TemeVec3<KilometersPerSecond>,
        position: { x: 0, y: 0, z: 0 } as TemeVec3,
        type: SpaceObjectType.BALLISTIC_MISSILE,
        totalVelocity: 0,
      } as unknown as BaseObject;

      dots.updatePosVel(missile, 0);

      // |(3,4,0)| = 5; first sample seeds totalVelocity directly.
      expect((missile as unknown as { totalVelocity: number }).totalVelocity).toBe(5);
    });

    it('skips velocity work for static objects but still writes position', () => {
      const stat = {
        id: 0,
        isStatic: () => true,
        position: { x: 0, y: 0, z: 0 } as TemeVec3,
      } as unknown as BaseObject;

      expect(() => dots.updatePosVel(stat, 0)).not.toThrow();
      expect((stat as unknown as { position: TemeVec3 }).position.x).toBe(7000);
    });
  });

  describe('getBestPosition', () => {
    const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
    const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
    const FAKE_PV = { position: { x: 100, y: 200, z: 300 }, velocity: { x: 1, y: 2, z: 3 } } as unknown as PosVel;
    let sat: Satellite;
    let objectCache: BaseObject[];
    let simMs: number;

    const setSimTime = (ms: number) => {
      simMs = ms;
    };

    beforeEach(() => {
      // index 0 is a real active TLE satellite; other slots read straight from the buffer.
      sat = new Satellite({ tle1, tle2 });
      sat.id = 0;
      sat.active = true;
      objectCache = [sat];

      // Buffer holds a sentinel distinct from the SGP4 result so the two paths are distinguishable.
      dots.positionData = new Float32Array([1, 2, 3, 40, 50, 60]);

      setSimTime(1_000_000);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache } as never);
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({
        get simulationTimeObj() {
          return new Date(simMs);
        },
      } as never);
    });

    it('propagates an active TLE satellite with SGP4 instead of reading the buffer', () => {
      const eciSpy = vi.spyOn(sat, 'eci').mockReturnValue(FAKE_PV);

      expect(dots.getBestPositionArray(0)).toStrictEqual([100, 200, 300]);
      expect(eciSpy).toHaveBeenCalledTimes(1);
    });

    it('memoizes within a frame and re-propagates after the sim time changes', () => {
      const eciSpy = vi.spyOn(sat, 'eci').mockReturnValue(FAKE_PV);

      dots.getBestPositionArray(0);
      dots.getBestPosition(0);
      expect(eciSpy).toHaveBeenCalledTimes(1); // same frame -> one propagation

      setSimTime(2_000_000);
      dots.getBestPositionArray(0);
      expect(eciSpy).toHaveBeenCalledTimes(2); // new instant -> cache invalidated
    });

    it('returns a fresh copy each call so callers can mutate it', () => {
      vi.spyOn(sat, 'eci').mockReturnValue(FAKE_PV);

      const a = dots.getBestPositionArray(0);

      a[0] = 999;
      expect(dots.getBestPositionArray(0)).toStrictEqual([100, 200, 300]);
    });

    it('falls back to the buffer for a non-satellite / empty slot', () => {
      const eciSpy = vi.spyOn(sat, 'eci');

      // index 1 has no objectCache entry -> read positionData[1]
      expect(dots.getBestPositionArray(1)).toStrictEqual([40, 50, 60]);
      expect(eciSpy).not.toHaveBeenCalled();
    });

    it('does not propagate an inactive (decayed) satellite, keeping its (0,0,0) buffer value', () => {
      sat.active = false;
      dots.positionData = new Float32Array([0, 0, 0]);
      const eciSpy = vi.spyOn(sat, 'eci');

      expect(dots.getBestPositionArray(0)).toStrictEqual([0, 0, 0]);
      expect(eciSpy).not.toHaveBeenCalled();
    });

    it('does not propagate (mutating history) when history tracking is enabled', () => {
      vi.spyOn(sat, 'isHistoryEnabled', 'get').mockReturnValue(true);
      const eciSpy = vi.spyOn(sat, 'eci');

      expect(dots.getBestPositionArray(0)).toStrictEqual([1, 2, 3]);
      expect(eciSpy).not.toHaveBeenCalled();
    });
  });

  describe('GPU interpolation (Phase 2)', () => {
    it('rebuilds a_velocity with everything at/after orbitalSats zeroed (mirrors the CPU loop bound)', () => {
      // orbitalSats = 2 -> indices [0, 6) keep their velocity; [6, end) are zeroed so that
      // OEM sats / missiles / celestial bodies (which live past orbitalSats and are written to
      // positionData exactly each frame) are never extrapolated on the GPU.
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ orbitalSats: 2 } as never);

      dots.updateCruncherBuffers({ satVel: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) } as never);

      expect(Array.from(dots['gpuVelocityData_'] as Float32Array)).toStrictEqual([1, 2, 3, 4, 5, 6, 0, 0, 0]);
    });
  });
});
