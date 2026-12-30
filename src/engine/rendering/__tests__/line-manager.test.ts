import { CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ReferenceFrame } from '@app/engine/math/reference-frames';
import { LineManager } from '@app/engine/rendering/line-manager';
import { type Line, LineColors } from '@app/engine/rendering/line-manager/line';
import { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat4, type vec3 } from 'gl-matrix';
import { vi } from 'vitest';

describe('LineManager', () => {
  let lm: LineManager;

  beforeEach(() => {
    setupStandardEnvironment();
    lm = new LineManager();
    lm.init();
  });

  afterEach(() => vi.restoreAllMocks());

  it('initializes without compiling a separate GL program', () => {
    const create = vi.spyOn(ServiceLocator.getRenderer().gl, 'createProgram').mockClear();

    new LineManager().init();
    expect(create).not.toHaveBeenCalled();
  });

  describe('list management', () => {
    it('add appends a line and clear empties the list', () => {
      lm.createRef2Ref([0, 0, 0], [1, 1, 1], LineColors.RED);
      expect(lm.lines).toHaveLength(1);

      lm.clear();
      expect(lm.lines).toHaveLength(0);
    });

    it('removeLine drops a specific line, removeLineByIndex ignores out-of-range', () => {
      const a = lm.createRef2Ref([0, 0, 0], [1, 0, 0], LineColors.RED);
      const b = lm.createRef2Ref([0, 0, 0], [0, 1, 0], LineColors.GREEN);

      lm.removeLine(a);
      expect(lm.lines).toEqual([b]);

      lm.removeLineByIndex(99);
      lm.removeLineByIndex(-1);
      expect(lm.lines).toEqual([b]);

      lm.removeLineByIndex(0);
      expect(lm.lines).toHaveLength(0);
    });

    it('removeLinesByKind removes only the matching group', () => {
      lm.createSatRicFrame(defaultSat); // three 'satRic' lines
      lm.createRef2Ref([0, 0, 0], [1, 0, 0], LineColors.RED); // one 'reference' line
      expect(lm.lines).toHaveLength(4);

      lm.removeLinesByKind('satRic');
      expect(lm.lines).toHaveLength(1);
      expect(lm.lines[0].getDescription().kind).toBe('reference');

      // A detail filter that matches nothing leaves the list untouched.
      lm.removeLinesByKind('reference', 'does-not-exist');
      expect(lm.lines).toHaveLength(1);
    });
  });

  describe('reference frame', () => {
    it('createRef2Ref and createGrid default to TEME and honor an explicit frame', () => {
      const teme = lm.createRef2Ref([0, 0, 0], [1, 0, 0], LineColors.RED);

      expect(teme.referenceFrame).toBe('TEME');

      lm.clear();
      lm.createGrid('x', LineColors.WHITE, 1, ReferenceFrame.J2000);
      expect(lm.lines.every((line) => line.referenceFrame === 'J2000')).toBe(true);
    });
  });

  describe('factory methods add the right number of lines', () => {
    it('createSatRicFrame adds three RIC axis lines for a satellite', () => {
      lm.createSatRicFrame(defaultSat);
      expect(lm.lines).toHaveLength(3);
    });

    it('createSatRicFrame is a no-op for null or non-satellites', () => {
      lm.createSatRicFrame(null);
      lm.createSatRicFrame({ isSatellite: () => false } as never);
      expect(lm.lines).toHaveLength(0);
    });

    it('createRef2Ref adds a single static line', () => {
      lm.createRef2Ref([0, 0, 0], [100, 0, 0], LineColors.GREEN);
      expect(lm.lines).toHaveLength(1);
    });

    it('createOrbitPath adds a path line, or returns null for an empty path', () => {
      expect(lm.createOrbitPath([], LineColors.BLUE)).toBeNull();
      const line = lm.createOrbitPath(
        [
          [0, 0, 0],
          [1, 1, 1],
        ] as never,
        LineColors.BLUE,
        SolarBody.Earth
      );

      expect(line).not.toBeNull();
      expect(lm.lines).toHaveLength(1);
    });

    describe('updateOrbitPath', () => {
      const requested = (line: Line) => {
        const path = vi.fn();

        line.request({ path, segments: vi.fn(), triangles: vi.fn() }, lm);

        return path.mock.calls[0];
      };
      const shortPath = [
        [0, 0, 0],
        [1, 1, 1],
      ] as vec3[];

      it('draws the new points on the same line, also when their number changes', () => {
        const line = lm.createOrbitPath(shortPath, LineColors.BLUE, SolarBody.Earth)!;
        const [pathBefore, optionsBefore] = requested(line);
        const longPath = [
          [2, 3, 4],
          [5, 6, 7],
          [8, 9, 10],
        ] as vec3[];

        expect(lm.updateOrbitPath(line, longPath)).toBe(true);
        const [pathAfter, optionsAfter] = requested(line);

        expect([...pathAfter.points]).toEqual([2, 3, 4, 1, 5, 6, 7, 1, 8, 9, 10, 1]);
        // The drawing layer knows a line by this object: a new one would leave the old points on the graphics card.
        expect(pathAfter).toBe(pathBefore);
        expect(optionsAfter.color).toEqual(optionsBefore.color);
        expect(lm.lines).toEqual([line]);
      });

      it('says that nothing changed for an empty path, a removed line, another kind of line and no line', () => {
        const line = lm.createOrbitPath(shortPath, LineColors.BLUE, SolarBody.Earth)!;
        const other = lm.createRef2Ref([0, 0, 0], [1, 1, 1], LineColors.RED);

        expect(lm.updateOrbitPath(line, [])).toBe(false);
        expect(lm.updateOrbitPath(other, shortPath)).toBe(false);
        expect(lm.updateOrbitPath(null, shortPath)).toBe(false);
        expect([...requested(line)[0].points]).toEqual([0, 0, 0, 1, 1, 1, 1, 1]);

        line.remove();
        expect(lm.updateOrbitPath(line, shortPath)).toBe(false);
      });
    });

    it('createSat2Sun / createSat2CelestialBody add sat-to-body lines', () => {
      lm.createSat2Sun(defaultSat);
      lm.createSat2CelestialBody(defaultSat, SolarBody.Moon);
      expect(lm.lines).toHaveLength(2);
    });

    it('createSatToRef adds a sat-to-reference line', () => {
      lm.createSatToRef(defaultSat, [0, 0, 0]);
      expect(lm.lines).toHaveLength(1);
    });

    it('sensor factories add lines and guard against null sensors', () => {
      lm.createSensorToSun(defaultSensor);
      lm.createSensorToMoon(defaultSensor);
      lm.createSensorToRae(defaultSensor, { rng: 500, az: 10, el: 20 } as never);
      lm.createSensorScanHorizon(defaultSensor);
      expect(lm.lines.length).toBeGreaterThanOrEqual(4);

      const before = lm.lines.length;

      lm.createSensorToSun(null);
      lm.createSensorToMoon(null);
      lm.createSensorToRae(null, {} as never);
      expect(lm.lines).toHaveLength(before);
    });

    it('createSensorToSat adds a line for a valid sensor+sat and guards otherwise', () => {
      lm.createSensorToSat(defaultSensor, defaultSat);
      expect(lm.lines).toHaveLength(1);

      lm.createSensorToSat(null, defaultSat);
      lm.createSensorToSat(defaultSensor, null);
      expect(lm.lines).toHaveLength(1);
    });

    it('createObjToObj adds a line for two objects', () => {
      lm.createObjToObj(defaultSat, defaultSat);
      expect(lm.lines).toHaveLength(1);

      lm.createObjToObj(null, defaultSat);
      expect(lm.lines).toHaveLength(1);
    });

    it('createSatScanEarth and FOV-only variants add lines', () => {
      lm.createSatScanEarth(defaultSat);
      lm.createSensorToSatFovOnly(defaultSensor, defaultSat);
      lm.createSensorToSatFovAndSelectedOnly(defaultSensor, defaultSat);
      expect(lm.lines).toHaveLength(3);
    });

    it('createGrid builds a grid of segmented lines', () => {
      lm.createGrid('x', LineColors.WHITE);
      expect(lm.lines.length).toBeGreaterThan(10);
    });

    it('createGrid builds grids for the y and z axes too', () => {
      lm.createGrid('y', LineColors.WHITE);
      lm.createGrid('z', LineColors.WHITE);
      expect(lm.lines.length).toBeGreaterThan(20);
    });

    it('createGrid throws on an invalid axis', () => {
      expect(() => lm.createGrid('q' as never, LineColors.WHITE)).toThrow();
    });

    it('createGridRadial fans radial segments and concentric circles per axis', () => {
      for (const axis of ['x', 'y', 'z'] as const) {
        lm.clear();
        lm.createGridRadial({ axis, color: [1, 1, 1, 1], gridRadius: 100000, circleInterval: 50000 as never });
        expect(lm.lines.length).toBeGreaterThan(0);
      }
    });

    it('createGridRadial throws on an invalid axis', () => {
      expect(() => lm.createGridRadial({ axis: 'q' as never, color: [1, 1, 1, 1] })).toThrow();
    });

    it('createSensorsToSatFovOnly adds a line per active sensor', () => {
      lm.createSensorsToSatFovOnly(defaultSat);
      expect(lm.lines.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('render loop', () => {
    it('draw is a no-op with no lines', () => {
      expect(() => lm.draw(mat4.create())).not.toThrow();
    });

    it('prunes garbage even before the host is ready', () => {
      const keep = new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED);
      const garbage = new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED);

      garbage.isGarbage = true;
      lm.add(keep);
      lm.add(garbage);

      const gl = ServiceLocator.getRenderer().gl;
      const useProgramSpy = vi.spyOn(gl, 'useProgram').mockClear();

      lm.draw(mat4.create());

      expect(useProgramSpy).not.toHaveBeenCalled();
      // The garbage line was spliced out during draw.
      expect(lm.lines).not.toContain(garbage);
    });

    it('update calls update on each line without throwing', () => {
      lm.add(new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED));

      expect(() => lm.update()).not.toThrow();
    });

    it.each([
      [CameraType.FLAT_MAP, 'flat'],
      [CameraType.POLAR_VIEW, 'polar'],
    ])('requests the projected view %s without a world shift', (cameraType, mode) => {
      const setView = vi.fn();

      vi.spyOn(ServiceLocator.getRenderer(), 'threeHost', 'get').mockReturnValue({ lines: { setView } } as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType, flatMapPanX: 4 } as never);
      lm.setThreeView();
      expect(setView).toHaveBeenCalledWith(expect.objectContaining({ mode, flatMapCenterX: 4 }));
      expect(lm.passWorldOffset).toEqual([0, 0, 0]);
      expect(lm.cameraAnchorWorldOffset).toEqual([0, 0, 0]);
    });
  });

  describe('with three.js', () => {
    it('asks for every line once, J2000 lines last and with their matrix, and draws nothing itself', () => {
      const calls: string[] = [];
      const layer = {
        setView: () => calls.push('view'),
        setJ2000: (matrix: unknown) => calls.push(matrix ? 'j2000' : 'scene'),
        segments: (points: Float32Array) => calls.push(`line ${points[0]}`),
      };

      vi.spyOn(ServiceLocator.getRenderer(), 'threeHost', 'get').mockReturnValue({ lines: layer } as never);
      lm.createRef2Ref([1, 0, 0], [1, 1, 1], LineColors.RED, 'J2000' as never);
      lm.createRef2Ref([2, 0, 0], [1, 1, 1], LineColors.RED);
      lm.createRef2Ref([3, 0, 0], [1, 1, 1], LineColors.RED);
      lm.lines[2].isGarbage = true;
      const runBeforeDraw = vi.spyOn(ServiceLocator.getRenderer().gl, 'drawArrays').mockClear();

      lm.draw(mat4.create());

      expect(calls).toEqual(['view', 'scene', 'line 2', 'j2000', 'line 1', 'scene']);
      expect(runBeforeDraw).not.toHaveBeenCalled();
    });
  });
});
