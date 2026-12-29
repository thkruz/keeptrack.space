import { OemSatellite } from '@app/app/objects/oem-satellite';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LineColors } from '../line';
import { ObjToObjLine } from '../obj-to-obj-line';
import { SensorScanHorizonLine } from '../sensor-scan-horizon-line';
import { SurfaceLine, SurfacePoint } from '../surface-line';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const capture = (line: Any): number[][][] => {
  const calls: number[][][] = [];

  line.updateVertBuf = (p: number[][]) => {
    calls.push(p.map((pt) => Array.from(pt)));
  };

  return calls;
};

const asMissile = (x: number, y: number, z: number): MissileObject => {
  const m = Object.create(MissileObject.prototype) as Any;

  m.position = { x, y, z };

  return m;
};

const asOem = (x: number, y: number, z: number): OemSatellite => {
  const o = Object.create(OemSatellite.prototype) as Any;

  o.position = { x, y, z };

  return o;
};

describe('line-manager gates x7', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('ObjToObjLine.update', () => {
    const eci = (x: number, y: number, z: number) => vi.spyOn(defaultSat, 'eci').mockReturnValue({ position: { x, y, z } } as never);

    it('joins a missile and a satellite using their positions', () => {
      eci(7, 8, 9);
      const line = new ObjToObjLine(asMissile(1, 2, 3), defaultSat);
      const calls = capture(line);

      line.update();
      expect(calls).toEqual([
        [
          [1, 2, 3],
          [7, 8, 9],
        ],
      ]);
      expect(line.isGarbage).toBe(false);
    });

    it('uses the OEM position as the first end and a missile as the second', () => {
      const line = new ObjToObjLine(asOem(4, 5, 6), asMissile(1, 1, 1));
      const calls = capture(line);

      line.update();
      expect(calls).toEqual([
        [
          [4, 5, 6],
          [1, 1, 1],
        ],
      ]);
    });

    it('uses the satellite eci for the first end', () => {
      eci(3, 3, 3);
      const line = new ObjToObjLine(defaultSat, asMissile(2, 2, 2));
      const calls = capture(line);

      line.update();
      expect(calls).toEqual([
        [
          [3, 3, 3],
          [2, 2, 2],
        ],
      ]);
    });

    it('marks the line garbage when the first satellite is not in orbit', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      vi.spyOn(defaultSat, 'eci').mockReturnValue(null as never);
      const line = new ObjToObjLine(defaultSat, asMissile(2, 2, 2));
      const calls = capture(line);

      line.update();
      expect(line.isGarbage).toBe(true);
      expect(calls).toHaveLength(0);
      expect(debug).toHaveBeenCalledTimes(1);
    });

    it('marks the line garbage when the second satellite is not in orbit', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      vi.spyOn(defaultSat, 'eci').mockReturnValue(null as never);
      const line = new ObjToObjLine(asMissile(1, 1, 1), defaultSat);
      const calls = capture(line);

      line.update();
      expect(line.isGarbage).toBe(true);
      expect(calls).toHaveLength(0);
      expect(debug).toHaveBeenCalledTimes(1);
    });

    it('marks the line garbage when the first object is of an unsupported kind', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const line = new ObjToObjLine({ name: 'x' } as never, asMissile(1, 1, 1));

      line.update();
      expect(line.isGarbage).toBe(true);
      expect(debug).toHaveBeenCalledTimes(1);
    });

    it('marks the line garbage when the second object is of an unsupported kind', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const line = new ObjToObjLine(asMissile(1, 1, 1), { name: 'x' } as never);

      line.update();
      expect(line.isGarbage).toBe(true);
      expect(debug).toHaveBeenCalledTimes(1);
    });
  });

  describe('SensorScanHorizonLine.updateAzimuth_', () => {
    const make = (minAz: number, maxAz: number, face = 1, faces = 1) => new SensorScanHorizonLine({ minAz, maxAz } as Any, face, faces, LineColors.CYAN) as Any;

    beforeEach(() => {
      (globalThis as Any).settingsManager.lineScanSpeedRadar = 10;
    });

    it('advances by the scan speed inside the field of view', () => {
      const line = make(0, 90);

      line.updateAzimuth_();
      expect(line.az_).toBe(10);
      line.updateAzimuth_();
      expect(line.az_).toBe(20);
    });

    it('wraps back to the minimum past the maximum azimuth', () => {
      const line = make(0, 25);

      line.az_ = 20;
      line.updateAzimuth_();
      expect(line.az_).toBe(0);
    });

    it('wraps to zero past 360 and leaves a value below the minimum alone', () => {
      const line = make(100, 359.5);

      line.az_ = 355;
      line.updateAzimuth_();
      expect(line.az_).toBe(0);
    });

    it('keeps advancing inside a field of view that crosses north', () => {
      const line = make(300, 60);

      expect(line.minAz_).toBe(300);
      expect(line.maxAz_).toBe(-300);
      line.az_ = 300;
      line.updateAzimuth_();
      expect(line.az_).toBe(310);
    });

    it('splits the sweep into faces', () => {
      const second = make(0, 120, 2, 2);

      expect(second.minAz_).toBe(60);
      expect(second.maxAz_).toBe(120);
    });

    it('resets a wrapping range once the azimuth lies between its ends', () => {
      const line = make(350, 10);

      line.maxAz_ = 5;
      line.minAz_ = 350;
      line.az_ = 100;
      line.updateAzimuth_();
      expect(line.az_).toBe(350);
    });
  });

  describe('SurfaceLine', () => {
    const strip: SurfacePoint[] = [
      { lat: 0, lon: 0 },
      { lat: 1, lon: 1 },
      { lat: 2, lon: 2 },
      { lat: 3, lon: 3 },
      { lat: 4, lon: 4 },
      { lat: 5, lon: 5 },
    ];
    const ringPts = (n = 12): SurfacePoint[] => {
      const out: SurfacePoint[] = [];

      for (let i = 0; i <= n; i++) {
        const b = (i / n) * 2 * Math.PI;

        out.push({ lat: 10 + 2 * Math.cos(b), lon: 20 + 2 * Math.sin(b) });
      }

      return out;
    };
    const white = [1, 1, 1, 1] as Any;

    describe('setStrips', () => {
      it('records one strip call per solid strip and skips strips under two points', () => {
        const line = new SurfaceLine([strip, [{ lat: 1, lon: 1 }], strip.slice(0, 3)], white, false) as Any;

        expect(line.drawCalls_).toEqual([
          { mode: 'strip', first: 0, count: 6 },
          { mode: 'strip', first: 6, count: 3 },
        ]);
      });

      it('emits dashes as separate segments, two on and two off', () => {
        const line = new SurfaceLine([strip], white, true) as Any;

        // 5 segments: 0 and 1 drawn, 2 and 3 skipped, 4 drawn -> 3 segments, 6 vertices
        expect(line.drawCalls_).toEqual([{ mode: 'lines', first: 0, count: 6 }]);
      });

      it('drops strips that are too short and keeps a single-segment dashed strip', () => {
        const line = new SurfaceLine([strip.slice(0, 2)], white, true) as Any;

        expect(line.drawCalls_).toEqual([{ mode: 'lines', first: 0, count: 2 }]);
        line.setStrips([[], strip.slice(0, 1)], true);
        expect(line.drawCalls_).toEqual([]);
      });

      it('keeps the vertex data for Three and a zero vertex for an empty strip', () => {
        const line = new SurfaceLine([strip], white, false) as Any;

        line.setStrips([], false);
        expect(Array.from(line.points_)).toEqual([0, 0, 0, 0]);
        line.setStrips([strip], false);
        expect(line.points_).toHaveLength(24);
        expect(line.paths_[0].points.buffer).toBe(line.points_.buffer);
      });

      it('builds the fill alongside the strips and clears it when none is given', () => {
        const line = new SurfaceLine([ringPts()], white, false, { center: { lat: 10, lon: 20 } });

        expect(line.fillVertexCount).toBeGreaterThan(0);
        line.setStrips([ringPts()], false);
        expect(line.fillVertexCount).toBe(0);
      });
    });

    describe('setFill_', () => {
      it('leaves the fill empty without a fill or without a first strip', () => {
        const line = new SurfaceLine([], white, false) as Any;

        line.setFill_([], { center: { lat: 0, lon: 0 } });
        expect(line.fillCount_).toBe(0);
        line.setFill_([ringPts()], undefined);
        expect(line.fillCount_).toBe(0);
        expect(line.fillPoints_).toHaveLength(0);
      });

      it('rebuilds the fill points and records the alpha scale', () => {
        const line = new SurfaceLine([], white, false) as Any;

        line.setFill_([ringPts()], { center: { lat: 10, lon: 20 }, alphaScale: 0.6 });
        const buf = line.fillPoints_;

        expect(buf).toBeTruthy();
        expect(line.fillAlphaScale_).toBe(0.6);
        expect(line.fillCount_).toBeGreaterThan(0);
        line.setFill_([ringPts()], { center: { lat: 10, lon: 20 } });
        expect(line.fillPoints_).toEqual(buf);
        expect(line.fillAlphaScale_).toBe(0.25);
      });

      it('produces no triangles for a degenerate ring', () => {
        const line = new SurfaceLine([], white, false) as Any;

        line.setFill_(
          [
            [
              { lat: 0, lon: 0 },
              { lat: 1, lon: 1 },
            ],
          ],
          { center: { lat: 0, lon: 0 } }
        );
        expect(line.fillCount_).toBe(0);
      });
    });

    describe('request', () => {
      const makeLayer = () => ({ path: vi.fn(), segments: vi.fn(), triangles: vi.fn() });
      const view = { passWorldOffset: [0, 0, 0] as const };

      it('skips hidden and empty surfaces', () => {
        const layer = makeLayer();
        const hidden = new SurfaceLine([strip], white, false) as Any;

        hidden.isDraw_ = false;
        new SurfaceLine([], white, false).request(layer, view);
        hidden.request(layer, view);
        expect(layer.path).not.toHaveBeenCalled();
        expect(layer.segments).not.toHaveBeenCalled();
        expect(layer.triangles).not.toHaveBeenCalled();
      });

      it('requests Earth-fixed strips and dashed segments', () => {
        const layer = makeLayer();

        new SurfaceLine([strip], white, false).request(layer, view);
        new SurfaceLine([strip], white, true).request(layer, view);
        expect(layer.path).toHaveBeenCalledOnce();
        expect(layer.segments).toHaveBeenCalledOnce();
        expect(layer.path.mock.calls[0][1].isEarthFixed).toBe(true);
        expect(layer.segments.mock.calls[0][1].isEarthFixed).toBe(true);
      });

      it('requests the fill before the outline with scaled alpha', () => {
        const layer = makeLayer();
        const line = new SurfaceLine([ringPts()], white, false, { center: { lat: 10, lon: 20 }, alphaScale: 0.5 });

        line.request(layer, view);
        expect(layer.triangles).toHaveBeenCalledBefore(layer.path);
        expect(layer.triangles.mock.calls[0][0]).toHaveLength(line.fillVertexCount * 4);
        expect(layer.triangles.mock.calls[0][1].color[3]).toBe(0.5);
        expect(layer.path.mock.calls[0][1].color[3]).toBe(1);
      });

      it('requests a fill without outline calls', () => {
        const layer = makeLayer();
        const line = new SurfaceLine([ringPts()], white, false, { center: { lat: 10, lon: 20 } }) as Any;

        line.paths_ = [];
        line.drawCalls_ = [];
        line.request(layer, view);
        expect(layer.triangles).toHaveBeenCalledOnce();
        expect(layer.path).not.toHaveBeenCalled();
        expect(layer.segments).not.toHaveBeenCalled();
      });
    });
  });
});
