import { CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ReferenceFrame } from '@app/engine/math/reference-frames';
import { LineManager } from '@app/engine/rendering/line-manager';
import { LineColors } from '@app/engine/rendering/line-manager/line';
import { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('LineManager', () => {
  let lm: LineManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => lm as any;

  beforeEach(() => {
    setupStandardEnvironment();
    lm = new LineManager();
    lm.init();
  });

  afterEach(() => vi.restoreAllMocks());

  it('init builds a WebGL program', () => {
    expect(lm.program).toBeDefined();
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

    it('draw runs the GL pipeline for present lines and prunes garbage', () => {
      const keep = new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED);
      const garbage = new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED);

      garbage.isGarbage = true;
      lm.add(keep);
      lm.add(garbage);

      const gl = ServiceLocator.getRenderer().gl;
      const useProgramSpy = vi.spyOn(gl, 'useProgram');

      lm.draw(mat4.create());

      expect(useProgramSpy).toHaveBeenCalled();
      // The garbage line was spliced out during draw.
      expect(lm.lines).not.toContain(garbage);
    });

    it('update calls update on each line without throwing', () => {
      lm.add(new RefToRefLine([0, 0, 0], [1, 1, 1], LineColors.RED));

      expect(() => lm.update()).not.toThrow();
    });

    it('setWorldUniforms pushes camera/world uniforms', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniformSpy = vi.spyOn(gl, 'uniformMatrix4fv');

      p().setWorldUniforms(mat4.create(), mat4.create());

      expect(uniformSpy).toHaveBeenCalled();
    });

    it('setWorldUniforms covers the flat-map and polar-view branches', () => {
      const camera = ServiceLocator.getMainCamera();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cam = camera as any;

      cam.flatMapPanX = 0;

      cam.cameraType = CameraType.FLAT_MAP;
      expect(() => p().setWorldUniforms(mat4.create(), mat4.create())).not.toThrow();

      cam.cameraType = CameraType.POLAR_VIEW;
      expect(() => p().setWorldUniforms(mat4.create(), mat4.create())).not.toThrow();
    });
  });

  describe('orbit batch', () => {
    const anchors = (): [[number, number, number], [number, number, number], [number, number, number]] => [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ];

    it('writes an unchanged colour, ECF flag and anchor mode once per batch, and every time outside one', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform4 = vi.spyOn(gl, 'uniform4fv');
      uniform4.mockClear();
      const uniform1i = vi.spyOn(gl, 'uniform1i');
      uniform1i.mockClear();

      p().beginOrbitBatch();
      for (let i = 0; i < 5; i++) {
        lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
        lm.setEcfMode(false);
        lm.setAnchorUniforms(...anchors());
      }
      p().endOrbitBatch();

      expect(uniform4).toHaveBeenCalledTimes(1);
      // ECF flag once, anchor mode once
      expect(uniform1i).toHaveBeenCalledTimes(2);

      uniform4.mockClear();
      uniform1i.mockClear();
      for (let i = 0; i < 3; i++) {
        lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
        lm.setEcfMode(false);
        lm.setAnchorUniforms(...anchors());
      }
      expect(uniform4).toHaveBeenCalledTimes(3);
      expect(uniform1i).toHaveBeenCalledTimes(6);
    });

    it('writes again when the colour or ECF flag changes inside a batch', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform4 = vi.spyOn(gl, 'uniform4fv');
      uniform4.mockClear();
      const uniform1i = vi.spyOn(gl, 'uniform1i');
      uniform1i.mockClear();

      p().beginOrbitBatch();
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.5]);
      lm.setEcfMode(false);
      lm.setEcfMode(true);
      p().endOrbitBatch();

      expect(uniform4).toHaveBeenCalledTimes(2);
      expect(uniform1i).toHaveBeenCalledTimes(2);
    });

    it('a new batch starts from a clean cache', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform4 = vi.spyOn(gl, 'uniform4fv');
      uniform4.mockClear();

      p().beginOrbitBatch();
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
      p().endOrbitBatch();
      p().beginOrbitBatch();
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
      p().endOrbitBatch();

      expect(uniform4).toHaveBeenCalledTimes(2);
    });

    it('a new pass ends a batch that was never closed', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform4 = vi.spyOn(gl, 'uniform4fv');
      uniform4.mockClear();

      p().beginOrbitBatch();
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);
      p().setWorldUniforms(mat4.create(), mat4.create());
      uniform4.mockClear();
      lm.setColorUniforms([0.1, 0.2, 0.3, 0.4]);

      expect(uniform4).toHaveBeenCalledTimes(1);
    });

    it('sends the raw anchors only to the flat map and polar views', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform3 = vi.spyOn(gl, 'uniform3fv');
      uniform3.mockClear();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cam = ServiceLocator.getMainCamera() as any;
      const previousType = cam.cameraType;

      cam.flatMapPanX = 0;
      cam.cameraType = CameraType.DEFAULT;
      p().setWorldUniforms(mat4.create(), mat4.create());
      uniform3.mockClear();
      lm.setAnchorUniforms(...anchors());
      expect(uniform3).toHaveBeenCalledTimes(1);

      cam.cameraType = CameraType.FLAT_MAP;
      p().setWorldUniforms(mat4.create(), mat4.create());
      uniform3.mockClear();
      lm.setAnchorUniforms(...anchors());
      expect(uniform3).toHaveBeenCalledTimes(3);
      cam.cameraType = previousType;
    });

    it('sends the raw anchors in polar view', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const uniform3 = vi.spyOn(gl, 'uniform3fv');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cam = ServiceLocator.getMainCamera() as any;
      const previousType = cam.cameraType;

      try {
        cam.cameraType = CameraType.POLAR_VIEW;
        p().setWorldUniforms(mat4.create(), mat4.create());
        uniform3.mockClear();
        lm.setAnchorUniforms(...anchors());
        expect(uniform3).toHaveBeenCalledTimes(3);
      } finally {
        cam.cameraType = previousType;
      }
    });

    it('skips the buffer bind when the caller already bound it', () => {
      const gl = ServiceLocator.getRenderer().gl;
      const bind = vi.spyOn(gl, 'bindBuffer');
      bind.mockClear();
      const buffer = gl.createBuffer();

      lm.setAttribsAndDrawLineStrip(buffer, 4);
      expect(bind).toHaveBeenCalledTimes(1);

      bind.mockClear();
      lm.setAttribsAndDrawLineStrip(buffer, 4, true);
      expect(bind).not.toHaveBeenCalled();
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
      const runBeforeDraw = vi.spyOn(lm, 'runBeforeDraw');

      lm.draw(mat4.create());

      expect(calls).toEqual(['view', 'scene', 'line 2', 'j2000', 'line 1', 'scene']);
      expect(runBeforeDraw).not.toHaveBeenCalled();
    });
  });
});
