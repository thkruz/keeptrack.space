import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { checkForNaN, onmessageProcessing, PositionCruncherIncomingMsg, propagationLoop, resetInactiveMarkers, sendDataToSatSet } from '@app/webworker/positionCruncher';
import { Sgp4, SpaceObjectType, Sun } from '@ootk/src/main';
import { vi } from 'vitest';

// PosCruncherMsgType is a const enum (erased); use literal values.
const MSG = {
  OBJ_DATA: 0,
  OFFSET: 1,
  SAT_EDIT: 2,
  SENSOR: 4,
  SUNLIGHT_VIEW: 6,
  CAMERA_DATA: 8,
} as const;

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
// Same epoch, very different orbit (polar, higher altitude).
const TLE2_EDIT = '2 25544  98.0000 100.0000 0010000 130.5360 325.0288 14.20000000563537';

type Posted = { satPos?: Float32Array; satInView?: Int8Array; satInSun?: Int8Array };

const send = (data: Record<string, unknown>) => onmessageProcessing({ data } as unknown as PositionCruncherIncomingMsg);
const sat = { tle1: TLE1, tle2: TLE2, active: true };

let posted: Posted[] = [];

const lastPos = (): number[] => Array.from(posted.filter((p) => p.satPos).at(-1)!.satPos!);
const sensorOf = (type: number) => ({ lat: 35, lon: -106, alt: 1.5, minAz: 0, maxAz: 360, minEl: 10, maxEl: 90, minRng: 0, maxRng: 5556, name: 'S', type });
const radar = SpaceObjectType.PHASED_ARRAY_RADAR as number;
const optical = SpaceObjectType.OPTICAL as number;

/** Loads a catalog with culling off. OBJ_DATA propagates synchronously, so every satellite has a position afterwards. */
const freshCatalog = (objs: Record<string, unknown>[] = [sat], opts: { sun?: boolean; sensors?: unknown[] } = {}) => {
  send({ typ: MSG.CAMERA_DATA, isFrustumCullingEnabled: false });
  send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: Boolean(opts.sun) });
  send({ typ: MSG.SENSOR, sensor: opts.sensors ?? [] });
  send({ typ: MSG.OBJ_DATA, dat: JSON.stringify(objs), seqNum: 1, fieldOfViewSetLength: 0 });
};

describe('positionCruncher gate coverage', () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: Date.UTC(2008, 8, 20, 12, 0, 0) });
  });

  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: Posted) => {
      posted.push({
        satPos: payload.satPos ? new Float32Array(payload.satPos) : undefined,
        satInView: payload.satInView ? new Int8Array(payload.satInView) : undefined,
        satInSun: payload.satInSun ? new Int8Array(payload.satInSun) : undefined,
      });
    }) as unknown as typeof globalThis.postMessage;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips a failed copy without sending a partial frame or detaching propagation data', () => {
    freshCatalog();
    const before = lastPos();

    posted = [];
    vi.spyOn(Float32Array.prototype, 'slice').mockImplementationOnce(() => {
      throw new Error('out of memory');
    });
    sendDataToSatSet();
    expect(posted).toHaveLength(0);
    sendDataToSatSet();
    expect(lastPos()).toEqual(before);
  });

  describe('SAT_EDIT', () => {
    it('replaces the satrec so the next cycle propagates the edited orbit', () => {
      freshCatalog();
      const before = lastPos();

      send({ typ: MSG.SAT_EDIT, id: 0, tle1: TLE1, tle2: TLE2_EDIT });
      propagationLoop();
      const after = lastPos();

      expect(before.some((v) => v !== 0)).toBe(true);
      expect(after).not.toEqual(before);
    });

    it('ignores an id outside the catalog', () => {
      freshCatalog();
      const create = vi.spyOn(Sgp4, 'createSatrec');

      send({ typ: MSG.SAT_EDIT, id: 99, tle1: TLE1, tle2: TLE2_EDIT });

      expect(create).not.toHaveBeenCalled();
    });

    it('ignores a negative id', () => {
      freshCatalog();
      const create = vi.spyOn(Sgp4, 'createSatrec');

      send({ typ: MSG.SAT_EDIT, id: -1, tle1: TLE1, tle2: TLE2_EDIT });

      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('frustum and Earth occlusion tiering', () => {
    const vp = (w = 1, sx = 1e-6) => {
      const m = new Float32Array(16);

      m[0] = sx;
      m[5] = sx;
      m[10] = sx;
      m[15] = w;

      return m;
    };

    /** Returns whether the satellite was propagated on the first cycle that recomputes visibility. */
    const isPropagatedWithCamera = (camera: { vpMatrix: Float32Array; camMul: number }, propRate = 1): boolean => {
      freshCatalog();
      const [x, y, z] = lastPos();

      send({
        typ: MSG.CAMERA_DATA,
        vpMatrix: camera.vpMatrix,
        camPosEci: new Float32Array([x * camera.camMul, y * camera.camMul, z * camera.camMul]),
        isFrustumCullingEnabled: true,
      });
      if (propRate !== 1) {
        send({ typ: MSG.OFFSET, staticOffset: 0, dynamicOffsetEpoch: Date.now(), propRate });
        // OFFSET skips one visibility update; burn it
        propagationLoop();
      }
      const spy = vi.spyOn(Sgp4, 'propagate');

      // Visibility is recomputed every fifth cycle; run until a recompute has happened.
      for (let c = 0; c < 5; c++) {
        propagationLoop();
      }
      spy.mockClear();
      // The cycle after a recompute throttles off-screen satellites (stagger offset keeps the index off the refresh cycle).
      propagationLoop();

      return spy.mock.calls.length === 1;
    };

    it('keeps a satellite that is in the frustum and not occluded on-screen', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(), camMul: 2 })).toBe(true);
    });

    it('throttles a satellite hidden behind the Earth', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(), camMul: -2 })).toBe(false);
    });

    it('skips the occlusion test at high propagation rates', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(), camMul: -2 }, 100)).toBe(true);
    });

    it('throttles a satellite behind the camera plane (w <= 0)', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(-1), camMul: 2 })).toBe(false);
    });

    it('throttles a satellite outside the NDC range', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(1, 1), camMul: 2 })).toBe(false);
    });

    it('treats a camera coincident with the satellite as unoccluded', () => {
      expect(isPropagatedWithCamera({ vpMatrix: vp(), camMul: 1 })).toBe(true);
    });
  });

  describe('checkForNaN', () => {
    it('zeroes the position and velocity of an object whose position is NaN', () => {
      freshCatalog([sat, sat, sat]);
      const pos = new Float32Array(9).fill(5);
      const vel = new Float32Array(9).fill(7);

      pos[0] = NaN;
      pos[4] = NaN;
      checkForNaN(pos, vel);

      expect(Array.from(pos.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
      expect(Array.from(vel.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('catches NaN in the z component and leaves valid objects alone', () => {
      freshCatalog([sat, sat, sat]);
      const pos = new Float32Array(9).fill(5);
      const vel = new Float32Array(9).fill(7);

      pos[5] = NaN;
      checkForNaN(pos, vel);

      expect(Array.from(pos.slice(0, 3))).toEqual([5, 5, 5]);
      expect(Array.from(pos.slice(3, 6))).toEqual([0, 0, 0]);
      expect(Array.from(vel.slice(3, 6))).toEqual([0, 0, 0]);
      expect(Array.from(vel.slice(0, 3))).toEqual([7, 7, 7]);
    });
  });

  describe('checkForNaN last propagated object', () => {
    it('resets NaN in the last object the propagation loop wrote', () => {
      freshCatalog([sat, sat, sat]);
      const pos = new Float32Array(9).fill(5);
      const vel = new Float32Array(9).fill(7);

      pos[7] = NaN; // object index 2, the last index propagated (len === 2)
      checkForNaN(pos, vel);

      expect(Array.from(pos.slice(6, 9))).toEqual([0, 0, 0]);
      expect(Array.from(vel.slice(6, 9))).toEqual([0, 0, 0]);
      expect(Array.from(pos.slice(0, 6))).toEqual([5, 5, 5, 5, 5, 5]);
    });
  });

  describe('sunlight status', () => {
    it.each([
      [0.01, 0],
      [0.5, 1],
      [1, 2],
    ])('maps lighting ratio %s to sun status %s', (ratio, status) => {
      vi.spyOn(Sun, 'lightingRatio').mockReturnValue(ratio);
      freshCatalog([sat], { sun: true });

      expect(Array.from(posted.at(-1)!.satInSun!)).toEqual([status]);
    });
  });

  describe('sensor visibility', () => {
    it('single sensor: flags a satellite in the field of view', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);

      freshCatalog([sat], { sensors: [sensorOf(radar)] });

      expect(fov).toHaveBeenCalled();
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([1]);
    });

    it('single sensor: flags a satellite outside the field of view', () => {
      vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(false);

      freshCatalog([sat], { sensors: [sensorOf(radar)] });

      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([0]);
    });

    it('single optical sensor: skips a satellite in umbra without testing the field of view', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);

      vi.spyOn(Sun, 'lightingRatio').mockReturnValue(0);
      freshCatalog([sat], { sun: true, sensors: [sensorOf(optical)] });

      expect(fov).not.toHaveBeenCalled();
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([0]);
    });

    it('multiple sensors: stops at the first sensor that sees the satellite', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);

      freshCatalog([sat], { sensors: [sensorOf(radar), sensorOf(radar)] });

      expect(fov).toHaveBeenCalledTimes(1);
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([1]);
    });

    it('multiple sensors: tries every sensor when none sees the satellite', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(false);

      freshCatalog([sat], { sensors: [sensorOf(radar), sensorOf(radar)] });

      expect(fov).toHaveBeenCalledTimes(2);
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([0]);
    });

    it('multiple sensors: optical sensors skip umbral satellites but radars still see them', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);

      vi.spyOn(Sun, 'lightingRatio').mockReturnValue(0);
      freshCatalog([sat], { sun: true, sensors: [sensorOf(optical), sensorOf(radar)] });

      expect(fov).toHaveBeenCalledTimes(1);
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([1]);
    });

    it('multiple sensors: a sensor whose look angle throws is skipped', () => {
      const fov = vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);

      vi.spyOn(DetailedSensor.prototype, 'llaRad').mockImplementationOnce(() => {
        throw new Error('bad site');
      });
      freshCatalog([sat], { sensors: [sensorOf(radar), sensorOf(radar)] });

      expect(fov).toHaveBeenCalledTimes(1);
      expect(Array.from(posted.at(-1)!.satInView!)).toEqual([1]);
    });
  });

  describe('resetInactiveMarkers', () => {
    it('zeroes every active object from the start index and stops at the first inactive one', () => {
      freshCatalog([sat, { lat: 1, lon: 1, alt: 0, active: true }, { lat: 0 }]);
      expect(
        lastPos()
          .slice(0, 3)
          .some((v) => v !== 0)
      ).toBe(true);

      resetInactiveMarkers(0);
      sendDataToSatSet();

      expect(lastPos().slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('does nothing when the start index is past the last object', () => {
      freshCatalog([sat]);
      const before = lastPos();

      resetInactiveMarkers(5);
      sendDataToSatSet();

      expect(lastPos()).toEqual(before);
    });
  });

  describe('sendDataToSatSet', () => {
    it('sends empty in-view and in-sun arrays when neither mode is on', () => {
      freshCatalog();
      posted = [];
      sendDataToSatSet();

      expect(posted[0].satInView).toHaveLength(0);
      expect(posted[0].satInSun).toHaveLength(0);
    });

    it('sends the live in-view and in-sun arrays when both modes are on', () => {
      vi.spyOn(DetailedSensor.prototype, 'isRaeInFov').mockReturnValue(true);
      freshCatalog([sat], { sun: true, sensors: [sensorOf(radar)] });
      posted = [];
      sendDataToSatSet();

      expect(posted[0].satInView).toHaveLength(1);
      expect(posted[0].satInSun).toHaveLength(1);
    });

    it('swallows a postMessage failure under the test runner', () => {
      freshCatalog();
      const post = vi.fn(() => {
        throw new Error('detached');
      });

      globalThis.postMessage = post as unknown as typeof globalThis.postMessage;
      sendDataToSatSet();

      expect(post).toHaveBeenCalledTimes(1);
    });
  });
});
