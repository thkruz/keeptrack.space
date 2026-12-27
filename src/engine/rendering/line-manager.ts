import { isOemObject, OemObject } from '@app/engine/objects/oem-object';

/* eslint-disable max-depth */
/* eslint-disable complexity */
/* eslint-disable camelcase */

import { settingsManager } from '@app/engine/core/engine-settings';
import { Singletons, SolarBody } from '@app/engine/core/interfaces';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
import { WebGlProgramHelper } from '@app/engine/rendering/webgl-program';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { BaseObject, Degrees, Kilometers, RaeVec3, Satellite } from '@ootk/src/main';
import { mat4, vec3, vec4 } from 'gl-matrix';
import { CameraType } from '../camera/camera-type';
import { Container } from '../core/container';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { getTemeToJ2000Matrix, ReferenceFrame } from '../math/reference-frames';
import { EARTH_OBLIQUITY_RADIANS, RADIUS_OF_EARTH } from '../utils/constants';
import { glsl } from '../utils/development/formatter';
import { CounterStage, FrameProfiler } from '../utils/frame-profiler';
import { DepthManager } from './depth-manager';
import { isHostLine } from './line-manager/host-lines';
import { Line, LineColor, LineColors } from './line-manager/line';
import { ObjToObjLine } from './line-manager/obj-to-obj-line';
import { OrbitPathLine } from './line-manager/orbit-path';
import { RefToRefLine } from './line-manager/ref-to-ref-line';
import { SatRicLine } from './line-manager/sat-ric-line';
import { SatScanEarthLine } from './line-manager/sat-scan-earth-line';
import { SatToCelestialBodyLine } from './line-manager/sat-to-celestial-body';
import { SatToRefLine } from './line-manager/sat-to-ref-line';
import { SatToSunLine } from './line-manager/sat-to-sun-line';
import { SensorMarkerLine } from './line-manager/sensor-marker-line';
import { SensorScanHorizonLine } from './line-manager/sensor-scan-horizon-line';
import { SensorToMoonLine } from './line-manager/sensor-to-moon-line';
import { SensorToRaeLine } from './line-manager/sensor-to-rae-line';
import { SensorToSatLine } from './line-manager/sensor-to-sat-line';
import { SensorToSunLine } from './line-manager/sensor-to-sun-line';
import { WGS84_GLSL } from './shaders/wgs84-glsl';
import type { LineLayer } from './three/line-layer';
import { getLineLayer } from './three/lines';

export class LineManager {
  attribs = {
    a_position: new BufferAttribute({
      location: 0,
      vertices: 4,
      offset: 0,
      stride: 0,
    }),
  };
  uniforms_ = {
    u_color: null as unknown as WebGLUniformLocation,
    u_mVMatrix: null as unknown as WebGLUniformLocation,
    u_pCamMatrix: null as unknown as WebGLUniformLocation,
    worldOffset: null as unknown as WebGLUniformLocation,
    logDepthBufFC: null as unknown as WebGLUniformLocation,
    u_flatMapMode: null as unknown as WebGLUniformLocation,
    u_gmst: null as unknown as WebGLUniformLocation,
    u_earthRadius: null as unknown as WebGLUniformLocation,
    u_flatMapCenterX: null as unknown as WebGLUniformLocation,
    u_ecfMode: null as unknown as WebGLUniformLocation,
    u_anchorMode: null as unknown as WebGLUniformLocation,
    u_anchorLocal: null as unknown as WebGLUniformLocation,
    u_anchorRawBuf: null as unknown as WebGLUniformLocation,
    u_anchorRawEci: null as unknown as WebGLUniformLocation,
    u_gmstCos: null as unknown as WebGLUniformLocation,
    u_gmstSin: null as unknown as WebGLUniformLocation,
  };

  /** World offset applied to the current line pass (zero in 2D projections); set in {@link setWorldUniforms}. */
  passWorldOffset: [number, number, number] = [0, 0, 0];
  /**
   * World offset for camera-anchored lines (celestial-sphere geometry like
   * constellation figures, which must never parallax). Equals the camera
   * position in the render frame, or {@link passWorldOffset} in 2D projections
   * where anchoring is meaningless.
   */
  cameraAnchorWorldOffset: [number, number, number] = [0, 0, 0];

  /** Polar view uniforms assigned separately — some ANGLE backends strip them from conditional branches. */
  private polarUniforms_ = {
    u_polarViewMode: null as WebGLUniformLocation | null,
    u_sensorEcef: null as WebGLUniformLocation | null,
    u_ecefToEnu: null as WebGLUniformLocation | null,
    u_polarRadius: null as WebGLUniformLocation | null,
  };
  program: WebGLProgram;

  lines = <Line[]>[];

  clear(): void {
    this.lines = [];
    EventBus.getInstance().emit(EventBusEvent.onLineAdded, this);
    EventBus.getInstance().emit(EventBusEvent.onLinesCleared, this);
  }

  add(line: Line): void {
    if (!isHostLine(line)) {
      throw new TypeError("LineManager.add: only the host's own line classes can be drawn; a custom line class is not supported");
    }

    this.lines.push(line);
    EventBus.getInstance().emit(EventBusEvent.onLineAdded, this);
  }

  /** Remove a single line. Emits {@link EventBusEvent.onLineAdded} so listeners refresh. */
  removeLine(line: Line): void {
    this.removeLineByIndex(this.lines.indexOf(line));
  }

  /** Remove the line at `index`. No-op for an out-of-range index. */
  removeLineByIndex(index: number): void {
    if (index < 0 || index >= this.lines.length) {
      return;
    }

    this.lines.splice(index, 1);
    EventBus.getInstance().emit(EventBusEvent.onLineAdded, this);
  }

  /**
   * Remove every line whose {@link Line.getDescription} matches `kind` (and `detail`, when
   * provided). Used by the line-management UI to drop a whole group at once.
   */
  removeLinesByKind(kind: string, detail?: string): void {
    let didRemove = false;

    for (let i = this.lines.length - 1; i >= 0; i--) {
      const desc = this.lines[i].getDescription();

      if (desc.kind === kind && (typeof detail !== 'string' || desc.detail === detail)) {
        this.lines.splice(i, 1);
        didRemove = true;
      }
    }

    if (didRemove) {
      EventBus.getInstance().emit(EventBusEvent.onLineAdded, this);
    }
  }

  createSatRicFrame(sat: Satellite | MissileObject | OemObject | null): void {
    if (!sat || !(sat instanceof Satellite)) {
      return;
    }

    this.add(new SatRicLine(sat, 'I', LineColors.GREEN));
    this.add(new SatRicLine(sat, 'R', LineColors.RED));
    this.add(new SatRicLine(sat, 'C', LineColors.BLUE));
  }

  createSatToRef(sat: Satellite | OemObject | MissileObject | null, ref: vec3, color = LineColors.PURPLE): void {
    if (!sat || !(sat instanceof Satellite || isOemObject(sat))) {
      return;
    }

    this.add(new SatToRefLine(sat, ref, color));
  }

  createSat2Sun(sat: Satellite | MissileObject | OemObject | null): void {
    if (!sat || !(sat instanceof Satellite || isOemObject(sat))) {
      return;
    }

    this.add(new SatToSunLine(sat));
  }

  createSat2CelestialBody(sat: Satellite | MissileObject | OemObject | null, body: SolarBody): void {
    if (!sat || !(sat instanceof Satellite || isOemObject(sat))) {
      return;
    }

    this.add(new SatToCelestialBodyLine(sat, body));
  }

  createRef2Ref(ref1: vec3, ref2: vec3, color: vec4, referenceFrame = ReferenceFrame.TEME, isCameraAnchored = false): RefToRefLine {
    const line = new RefToRefLine(ref1, ref2, color);

    line.referenceFrame = referenceFrame;
    line.isCameraAnchored = isCameraAnchored;
    this.add(line);

    return line;
  }

  createOrbitPath(path: vec3[] | vec4[], color: vec4, solarBody = SolarBody.Sun): OrbitPathLine | null {
    if (!path || path.length === 0) {
      return null;
    }

    const orbitPathLine = new OrbitPathLine(path, color, solarBody);

    this.add(orbitPathLine);

    return orbitPathLine;
  }

  createSensorToSun(sensor: DetailedSensor | null): void {
    if (!sensor) {
      return;
    }
    this.add(new SensorToSunLine(sensor));
  }

  createSensorToMoon(sensor: DetailedSensor | null): void {
    if (!sensor) {
      return;
    }
    this.add(new SensorToMoonLine(sensor));
  }

  createSatScanEarth(sat: Satellite | null, color?: vec4): void {
    if (!sat) {
      return;
    }
    this.add(new SatScanEarthLine(sat, color));
  }

  /**
   * Draw a short vertical marker above each sensor so the whole group can be
   * located on the globe without selecting it. `detail` groups the markers in
   * the line-management UI (and lets {@link removeLinesByKind} drop them together).
   */
  createSensorMarkers(sensors: DetailedSensor[], detail?: string, color = LineColors.RED): void {
    for (const sensor of sensors) {
      this.add(new SensorMarkerLine(sensor, detail, color));
    }
  }

  /** True when any sensor marker with this `detail` is currently drawn. */
  hasSensorMarkers(detail?: string): boolean {
    return this.lines.some((line) => {
      const desc = line.getDescription();

      return desc.kind === 'sensorMarker' && (typeof detail !== 'string' || desc.detail === detail);
    });
  }

  createSensorScanHorizon(sensor: DetailedSensor | null, face = 1, faces = 2, color = LineColors.CYAN): void {
    if (!sensor) {
      return;
    }

    this.add(new SensorScanHorizonLine(sensor, face, faces, color));
  }

  createSensorToRae(sensor: DetailedSensor | null, rae: RaeVec3, color?: vec4): void {
    if (!sensor) {
      return;
    }

    this.add(new SensorToRaeLine(sensor, rae, color));
  }

  createSensorToSat(sensor: DetailedSensor | null, sat: Satellite | MissileObject | OemObject | null, color?: vec4): void {
    if (!sensor || !sat || !(sat instanceof Satellite || isOemObject(sat))) {
      return;
    }

    this.add(new SensorToSatLine(sensor, sat, color));
  }

  createObjToObj(obj1: Satellite | OemObject | MissileObject | null, obj2: Satellite | MissileObject | OemObject | null, color?: vec4): ObjToObjLine | null {
    if (!obj1 || !obj2) {
      return null;
    }
    const line = new ObjToObjLine(obj1, obj2, color);

    this.add(line);

    return line;
  }

  createSensorToSatFovOnly(sensor: DetailedSensor | null, sat: Satellite | null, color?: vec4): void {
    if (!sensor || !sat) {
      return;
    }

    const line = new SensorToSatLine(sensor, sat, color);

    line.setDrawFovOnly(true);
    this.add(line);
  }

  createSensorToSatFovAndSelectedOnly(sensor: DetailedSensor | null, sat: Satellite | null, color?: vec4): void {
    if (!sensor || !sat || !(sat instanceof Satellite)) {
      return;
    }

    const line = new SensorToSatLine(sensor, sat, color);

    line.setDrawFovOnly(true);
    line.setDrawSelectedOnly(true);
    this.add(line);
  }

  createSensorsToSatFovOnly(sat: Satellite, color?: vec4): void {
    const sensorManagerInstance = ServiceLocator.getSensorManager();

    for (const sensor of sensorManagerInstance.getAllSensors()) {
      const line = new SensorToSatLine(sensor, sat, color);

      line.setDrawFovOnly(true);
      this.add(line);
    }
  }

  createGrid(type: 'x' | 'y' | 'z', color: LineColor, scalar = 1, referenceFrame = ReferenceFrame.TEME): void {
    if (type !== 'x' && type !== 'y' && type !== 'z') {
      throw new Error('Invalid type');
    }

    const num1 = 100000 / scalar;
    const num2 = num1 * 7 * scalar;
    const min = -7 * scalar;
    const max = 7 * scalar;

    // Split lines into 10 segments to reduce maximum length
    const segments = 10;
    const segmentLength = (num2 * 2) / segments; // Total length divided by segments

    const addSegment = (ref1: vec3, ref2: vec3): void => {
      const line = new RefToRefLine(ref1, ref2, color);

      line.referenceFrame = referenceFrame;
      this.add(line);
    };

    switch (type) {
      case 'x':
        for (let i = min; i <= max; i++) {
          // Horizontal lines (varying x)
          for (let seg = 0; seg < segments; seg++) {
            const startX = -num2 + seg * segmentLength;
            const endX = startX + segmentLength;

            addSegment([startX, i * num1, 0], [endX, i * num1, 0]);
          }
          // Vertical lines (varying y)
          for (let seg = 0; seg < segments; seg++) {
            const startY = -num2 + seg * segmentLength;
            const endY = startY + segmentLength;

            addSegment([i * num1, startY, 0], [i * num1, endY, 0]);
          }
        }
        break;
      case 'y':
        for (let i = min; i <= max; i++) {
          // Lines parallel to y-axis (varying y)
          for (let seg = 0; seg < segments; seg++) {
            const startY = -num2 + seg * segmentLength;
            const endY = startY + segmentLength;

            addSegment([0, startY, i * num1], [0, endY, i * num1]);
          }
          // Lines perpendicular to y-axis (varying z)
          for (let seg = 0; seg < segments; seg++) {
            const startZ = -num2 + seg * segmentLength;
            const endZ = startZ + segmentLength;

            addSegment([0, i * num1, startZ], [0, i * num1, endZ]);
          }
        }
        break;
      case 'z':
        for (let i = min; i <= max; i++) {
          // Lines parallel to z-axis (varying z)
          for (let seg = 0; seg < segments; seg++) {
            const startZ = -num2 + seg * segmentLength;
            const endZ = startZ + segmentLength;

            addSegment([i * num1, 0, startZ], [i * num1, 0, endZ]);
          }
          // Lines perpendicular to z-axis (varying x)
          for (let seg = 0; seg < segments; seg++) {
            const startX = -num2 + seg * segmentLength;
            const endX = startX + segmentLength;

            addSegment([startX, 0, i * num1], [endX, 0, i * num1]);
          }
        }
        break;
      default:
        break;
    }
  }

  createGridRadial(params: {
    axis: 'x' | 'y' | 'z';
    color: LineColor;
    opacity?: number;
    gridRadius?: number;
    angleStep?: number;
    segments?: number;
    circleInterval?: number;
    circleSegments?: number;
    referenceFrame?: ReferenceFrame;
  }): void {
    const {
      axis,
      color,
      opacity = 1.0,
      gridRadius = 700000,
      angleStep = 20 as Degrees,
      segments = 5,
      circleInterval = 10000 as Kilometers, // Circle every 10,000km
      circleSegments = 36 as Degrees, // Number of segments per circle (10 degrees each)
      referenceFrame = ReferenceFrame.J2000,
    } = params;

    color[3] = opacity;

    if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
      throw new Error('Invalid axis');
    }

    const segmentLength = gridRadius / segments;

    switch (axis) {
      case 'y':
        // Fan out in the YZ plane (perpendicular to X axis)
        for (let angle = 0; angle < 360; angle += angleStep) {
          const radians = (angle * Math.PI) / 180;

          // Create segmented radial line from origin to outer edge
          for (let seg = 0; seg < segments; seg++) {
            const startDist = Math.max(seg * segmentLength, 1000);
            const endDist = (seg + 1) * segmentLength;
            const startY = startDist * Math.cos(radians);
            const startZ = startDist * Math.sin(radians);
            const segEndY = endDist * Math.cos(radians);
            const segEndZ = endDist * Math.sin(radians);
            const radialLineSegment = new RefToRefLine([0, startY, startZ], [0, segEndY, segEndZ], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }

        // Add concentric circles
        for (let r = circleInterval; r <= gridRadius; r += circleInterval) {
          for (let i = 0; i < circleSegments; i++) {
            const angle1 = (((i * 360) / circleSegments) * Math.PI) / 180;
            const angle2 = ((((i + 1) * 360) / circleSegments) * Math.PI) / 180;

            const y1 = r * Math.cos(angle1);
            const z1 = r * Math.sin(angle1);
            const y2 = r * Math.cos(angle2);
            const z2 = r * Math.sin(angle2);
            const radialLineSegment = new RefToRefLine([0, y1, z1], [0, y2, z2], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }
        break;

      case 'z':
        // Fan out in the XZ plane (perpendicular to Y axis)
        for (let angle = 0; angle < 360; angle += angleStep) {
          const radians = (angle * Math.PI) / 180;

          // Create segmented radial line from origin to outer edge
          for (let seg = 0; seg < segments; seg++) {
            const startDist = Math.max(seg * segmentLength, 1000);
            const endDist = (seg + 1) * segmentLength;
            const startX = startDist * Math.cos(radians);
            const startZ = startDist * Math.sin(radians);
            const segEndX = endDist * Math.cos(radians);
            const segEndZ = endDist * Math.sin(radians);
            const radialLineSegment = new RefToRefLine([startX, 0, startZ], [segEndX, 0, segEndZ], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }

        // Add concentric circles
        for (let r = circleInterval; r <= gridRadius; r += circleInterval) {
          for (let i = 0; i < circleSegments; i++) {
            const angle1 = (((i * 360) / circleSegments) * Math.PI) / 180;
            const angle2 = ((((i + 1) * 360) / circleSegments) * Math.PI) / 180;

            const x1 = r * Math.cos(angle1);
            const z1 = r * Math.sin(angle1);
            const x2 = r * Math.cos(angle2);
            const z2 = r * Math.sin(angle2);
            const radialLineSegment = new RefToRefLine([x1, 0, z1], [x2, 0, z2], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }
        break;

      case 'x':
        // Fan out in the XY plane (perpendicular to Z axis)
        for (let angle = 0; angle < 360; angle += angleStep) {
          const radians = (angle * Math.PI) / 180;

          // Create segmented radial line from origin to outer edge
          for (let seg = 0; seg < segments; seg++) {
            const startDist = Math.max(seg * segmentLength, 1000);
            const endDist = (seg + 1) * segmentLength;
            const startX = startDist * Math.cos(radians);
            const startY = startDist * Math.sin(radians);
            const segEndX = endDist * Math.cos(radians);
            const segEndY = endDist * Math.sin(radians);
            const radialLineSegment = new RefToRefLine([startX, startY, 0], [segEndX, segEndY, 0], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }

        // Add concentric circles
        for (let r = circleInterval; r <= gridRadius; r += circleInterval) {
          for (let i = 0; i < circleSegments; i++) {
            const angle1 = (((i * 360) / circleSegments) * Math.PI) / 180;
            const angle2 = ((((i + 1) * 360) / circleSegments) * Math.PI) / 180;

            const x1 = r * Math.cos(angle1);
            const y1 = r * Math.sin(angle1);
            const x2 = r * Math.cos(angle2);
            const y2 = r * Math.sin(angle2);
            const radialLineSegment = new RefToRefLine([x1, y1, 0], [x2, y2, 0], color);

            radialLineSegment.referenceFrame = referenceFrame;
            this.add(radialLineSegment);
          }
        }
        break;

      default:
        break;
    }
  }

  draw(projectionCameraMatrix: mat4, tgtBuffer = null as WebGLFramebuffer | null): void {
    if (this.lines.length === 0) {
      return;
    }

    FrameProfiler.getInstance().addCounter(CounterStage.lines, this.lines.length);

    for (let i = this.lines.length - 1; i >= 0; i--) {
      if (this.lines[i].isGarbage) {
        this.lines.splice(i, 1);
      }
    }
    const layer = getLineLayer();

    if (layer) {
      this.requestLines_(layer);

      return;
    }

    const modelViewMatrix = mat4.create();
    const gl = ServiceLocator.getRenderer().gl;

    // Default to 1 so no transformation
    mat4.identity(modelViewMatrix);

    this.runBeforeDraw(modelViewMatrix, projectionCameraMatrix, tgtBuffer);

    const temeLines = this.lines.filter((line) => line.referenceFrame === 'TEME');
    const j2000Lines = this.lines.filter((line) => line.referenceFrame === 'J2000');

    for (const line of temeLines) {
      this.drawLine_(line, gl);
    }

    gl.uniformMatrix4fv(this.uniforms_.u_mVMatrix, false, LineManager.j2000Matrix_());

    for (const line of j2000Lines) {
      this.drawLine_(line, gl);
    }

    this.runAfterDraw();
  }

  /** The lines of this frame for three.js, in the same order as {@link draw}. */
  private requestLines_(layer: LineLayer): void {
    this.setThreeView();
    for (const frame of ['TEME', 'J2000'] as const) {
      const lines = this.lines.filter((line) => line.referenceFrame === frame && !Object.hasOwn(line, 'draw'));

      if (lines.length > 0) {
        layer.setJ2000(frame === 'J2000' ? LineManager.j2000Matrix_() : null);
        lines.forEach((line) => line.request(layer, this));
      }
    }
    layer.setJ2000(null);
  }

  /** Tells three.js how the current view shows lines. The counterpart of {@link setWorldUniforms}. */
  setThreeView(): void {
    const { cameraType, flatMapPanX } = ServiceLocator.getMainCamera();
    const { sensorEcef, ecefToEnu } = ServiceLocator.getDotsManager();
    const mode = cameraType === CameraType.FLAT_MAP ? 'flat' : cameraType === CameraType.POLAR_VIEW ? 'polar' : 'globe';

    this.setPassOffsets_(mode !== 'globe');
    getLineLayer()?.setView({ mode, gmst: ServiceLocator.getTimeManager().gmst, flatMapCenterX: flatMapPanX, sensorEcef, ecefToEnu });
  }

  /** J2000 ecliptic to the frame of the scene */
  private static j2000Matrix_(): mat4 {
    const matrix = getTemeToJ2000Matrix(ServiceLocator.getTimeManager().simulationTimeObj);

    return mat4.rotateX(matrix, matrix, EARTH_OBLIQUITY_RADIANS);
  }

  /**
   * World offset of this pass, and the one for camera-anchored lines (constellations). The 2D projections work on
   * positions from the middle of the Earth, so both are zero there.
   */
  private setPassOffsets_(isProjected: boolean): void {
    this.passWorldOffset = isProjected ? [0, 0, 0] : ((Scene.getInstance().worldShift ?? [0, 0, 0]) as [number, number, number]);
    this.cameraAnchorWorldOffset = isProjected ? this.passWorldOffset : (ServiceLocator.getMainCamera().getCamPos() as [number, number, number]);
  }

  /** Draws one line; a line whose `draw` was replaced on the instance is skipped (it would receive the live context). */
  private drawLine_(line: Line, gl: WebGL2RenderingContext): void {
    if (Object.hasOwn(line, 'draw')) {
      return;
    }

    line.draw(gl, this);
  }

  update(): void {
    for (const line of this.lines) {
      line.update();
    }
  }

  runBeforeDraw(modelViewMatrix: mat4, projectionCameraMatrix: mat4, tgtBuffer: WebGLFramebuffer | null) {
    const { gl } = ServiceLocator.getRenderer();

    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    gl.useProgram(this.program);

    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    this.setWorldUniforms(modelViewMatrix, projectionCameraMatrix);

    gl.enableVertexAttribArray(this.attribs.a_position.location); // Enable
  }

  runAfterDraw() {
    const gl = ServiceLocator.getRenderer().gl;

    gl.enable(gl.DEPTH_TEST);
    gl.disableVertexAttribArray(this.attribs.a_position.location); // Disable
  }

  init() {
    const gl = ServiceLocator.getRenderer().gl;

    this.program = new WebGlProgramHelper(gl, this.shaders_.vert, this.shaders_.frag, this.attribs, this.uniforms_).program;

    // Assign polar view uniforms separately — some ANGLE backends strip these from conditional branches
    for (const name of Object.keys(this.polarUniforms_) as (keyof typeof this.polarUniforms_)[]) {
      this.polarUniforms_[name] = gl.getUniformLocation(this.program, name);
    }

    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      const camType = ServiceLocator.getMainCamera().cameraType;

      if (sat && camType !== CameraType.POLAR_VIEW && camType !== CameraType.PLANETARIUM && camType !== CameraType.ASTRONOMY) {
        const sensor = ServiceLocator.getSensorManager().getSensor();

        this.createSensorToSatFovAndSelectedOnly(sensor, sat as Satellite);
      }
    });
  }

  setAttribsAndDrawLineStrip(buffer: WebGLBuffer, segments: number, isBufferBound = false) {
    const gl = ServiceLocator.getRenderer().gl;

    if (!isBufferBound) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    }
    gl.vertexAttribPointer(this.attribs.a_position.location, 4, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(this.attribs.a_position.location);

    // Validate the buffer has enough data
    // DEBUGGING CODE - Uncomment if needed
    // const bufferSize = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
    // const requiredSize = segments * 4 * Float32Array.BYTES_PER_ELEMENT;
    // if (bufferSize < requiredSize) {
    //   console.warn(`LineManager: Buffer size (${bufferSize} bytes) is less than required size (${requiredSize} bytes). Adjusting segments to fit buffer.`);
    //   segments = Math.floor(bufferSize / (4 * Float32Array.BYTES_PER_ELEMENT));
    // }

    gl.drawArrays(gl.LINE_STRIP, 0, segments);
    gl.disableVertexAttribArray(this.attribs.a_position.location);
  }

  private isOrbitBatch_ = false;
  private batchColorValid_ = false;
  private readonly batchColor_ = [0, 0, 0, 0];
  private batchEcf_ = -1;
  private batchAnchorMode_ = false;
  /** True in the flat map and polar views, the only passes whose shader reads the raw anchor uniforms. */
  private needsRawAnchors_ = true;

  /**
   * Start a run of orbit-strip draws (one per object of a group overlay). Inside the run only the orbit setters
   * write this program's uniforms, so a uniform whose value did not change since the previous strip is not written
   * again (a group overlay of 100+ strips repeated the same colour, ECF flag and anchor-mode writes per strip).
   * Every other path writes unconditionally. Always pair with {@link endOrbitBatch}.
   */
  beginOrbitBatch() {
    this.isOrbitBatch_ = true;
    this.batchColorValid_ = false;
    this.batchEcf_ = -1;
    this.batchAnchorMode_ = false;
  }

  endOrbitBatch() {
    this.isOrbitBatch_ = false;
  }

  setColorUniforms(color: vec4) {
    if (this.isOrbitBatch_) {
      const last = this.batchColor_;

      if (this.batchColorValid_ && last[0] === color[0] && last[1] === color[1] && last[2] === color[2] && last[3] === color[3]) {
        return;
      }
      last[0] = color[0];
      last[1] = color[1];
      last[2] = color[2];
      last[3] = color[3];
      this.batchColorValid_ = true;
    }

    const gl = ServiceLocator.getRenderer().gl;

    gl.uniform4fv(this.uniforms_.u_color, color);
  }

  /**
   * Override the ECF-mode uniform for the next draw call. setWorldUniforms sets it
   * once per pass from the global isOrbitCruncherInEcf; the orbit manager flips it
   * per object so a missile's Earth-fixed (ECEF) line rotates to ECI in-shader each
   * frame (following the ground) while ECI satellite orbits in the same pass do not.
   */
  setEcfMode(isEcf: boolean) {
    const value = isEcf ? 1 : 0;

    if (this.isOrbitBatch_) {
      if (this.batchEcf_ === value) {
        return;
      }
      this.batchEcf_ = value;
    }

    const gl = ServiceLocator.getRenderer().gl;

    gl.uniform1i(this.uniforms_.u_ecfMode, value);
  }

  /**
   * Enable anchor-relative mode for the next orbit-strip draw. The strip's
   * vertices are small offsets from a float64 anchor (subtracted in the orbit
   * cruncher / path builder BEFORE float32 quantization), so full orbital
   * magnitudes never hit float32 - the ~4 m-per-ULP rounding re-roll of
   * absolute buffers is what made zoomed-in ECF orbit lines shiver.
   *
   * @param local anchorEciNow + worldShift, computed in float64 (small near the camera target)
   * @param rawBuf full-magnitude anchor in the buffer frame (ECEF in ECF mode, ECI else) for 2D projections
   * @param rawEci full-magnitude anchor rotated to current ECI, for the negative-alpha head vertex in 2D projections
   */
  setAnchorUniforms(local: [number, number, number], rawBuf: [number, number, number], rawEci: [number, number, number]) {
    const gl = ServiceLocator.getRenderer().gl;

    if (!this.isOrbitBatch_ || !this.batchAnchorMode_) {
      gl.uniform1i(this.uniforms_.u_anchorMode, 1);
      this.batchAnchorMode_ = true;
    }
    gl.uniform3fv(this.uniforms_.u_anchorLocal, local);
    // The vertex shader reads the two full-magnitude anchors only to reproject in the flat map and polar views.
    if (this.needsRawAnchors_) {
      gl.uniform3fv(this.uniforms_.u_anchorRawBuf, rawBuf);
      gl.uniform3fv(this.uniforms_.u_anchorRawEci, rawEci);
    }
  }

  setWorldUniforms(modelViewMatrix: mat4, projectionCameraMatrix: mat4) {
    const gl = ServiceLocator.getRenderer().gl;
    const mainCamera = ServiceLocator.getMainCamera();

    gl.uniformMatrix4fv(this.uniforms_.u_pCamMatrix, false, projectionCameraMatrix);
    gl.uniformMatrix4fv(this.uniforms_.u_mVMatrix, false, modelViewMatrix);

    const isFlatMap = mainCamera.cameraType === CameraType.FLAT_MAP;
    const isPolarView = mainCamera.cameraType === CameraType.POLAR_VIEW;

    this.needsRawAnchors_ = isFlatMap || isPolarView;
    // A pass always starts outside an orbit batch, whatever happened to the last one.
    this.isOrbitBatch_ = false;

    // Per-line worldOffset overrides (camera-anchored constellation lines) restore the pass value after drawing.
    this.setPassOffsets_(isFlatMap || isPolarView);
    gl.uniform3fv(this.uniforms_.worldOffset, this.passWorldOffset);

    // Always set u_gmst — needed by flat map, polar view, AND ECF mode
    const gmst = ServiceLocator.getTimeManager().gmst;

    gl.uniform1f(this.uniforms_.u_gmst, gmst);

    // Precomputed GMST cos/sin for the ECF-mode rotation (see ecefToEciCS in the
    // vertex shader). Uploading the raw gmst angle instead quantizes it to ~4.8e-7
    // rad as a float32 uniform - one frame of Earth rotation - jittering GEO-ECF
    // and missile lines. cos/sin are O(1) so float32 keeps them stable.
    gl.uniform1f(this.uniforms_.u_gmstCos, Math.cos(gmst));
    gl.uniform1f(this.uniforms_.u_gmstSin, Math.sin(gmst));
    gl.uniform1i(this.uniforms_.u_ecfMode, settingsManager.isOrbitCruncherInEcf ? 1 : 0);

    // Anchor mode is a per-orbit-strip override (see setAnchorUniforms); every
    // pass starts in legacy absolute-vertex mode so ad-hoc lines are unaffected.
    gl.uniform1i(this.uniforms_.u_anchorMode, 0);

    gl.uniform1i(this.uniforms_.u_flatMapMode, isFlatMap ? 1 : 0);
    if (this.polarUniforms_.u_polarViewMode) {
      gl.uniform1i(this.polarUniforms_.u_polarViewMode, isPolarView ? 1 : 0);
    }
    if (isFlatMap) {
      gl.uniform1f(this.uniforms_.u_earthRadius, RADIUS_OF_EARTH);
      gl.uniform1f(this.uniforms_.u_flatMapCenterX, mainCamera.flatMapPanX);
      gl.uniform1f(this.uniforms_.logDepthBufFC, 0.0);
    } else if (isPolarView) {
      const dotsManager = ServiceLocator.getDotsManager();

      gl.uniform1f(this.uniforms_.u_earthRadius, RADIUS_OF_EARTH);
      if (this.polarUniforms_.u_sensorEcef) {
        gl.uniform3fv(this.polarUniforms_.u_sensorEcef, dotsManager.sensorEcef);
      }
      if (this.polarUniforms_.u_ecefToEnu) {
        gl.uniformMatrix3fv(this.polarUniforms_.u_ecefToEnu, false, dotsManager.ecefToEnu);
      }
      if (this.polarUniforms_.u_polarRadius) {
        gl.uniform1f(this.polarUniforms_.u_polarRadius, RADIUS_OF_EARTH);
      }
      gl.uniform1f(this.uniforms_.logDepthBufFC, 0.0);
    } else {
      gl.uniform1f(this.uniforms_.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);
    }
  }

  private readonly shaders_ = {
    frag: glsl`#version 300 es
      precision highp float;

      in vec4 vColor;
      in float vAlpha;
      in vec3 v_eciPos;
      in float v_flatX;
      in float v_polarR;

      uniform float logDepthBufFC;
      uniform bool u_flatMapMode;
      uniform bool u_ecfMode;
      uniform float u_gmst;
      uniform float u_earthRadius;
      uniform float u_flatMapCenterX;

      out vec4 fragColor;

      void main(void) {
        // Discard line fragments below the horizon in polar view
        if (v_polarR > 1.0) discard;

        // Discard line fragments that cross the antimeridian.
        // Two complementary checks are used:
        // 1. Position divergence: the interpolated flat X diverges from the
        //    recomputed flat X (from ECI) for most of the crossing segment.
        // 2. Gradient check: near the vertices of a crossing segment, positions
        //    converge so check 1 fails. But the screen-space rate of change of
        //    v_flatX is enormous for crossing segments (spans the entire map width)
        //    while the actual ECI motion rate stays normal.
        if (u_flatMapMode) {
          float PI = 3.14159265359;
          float mapW = 2.0 * PI * u_earthRadius;
          float recomputedLon;
          if (u_ecfMode) {
            recomputedLon = atan(v_eciPos.y, v_eciPos.x);
          } else {
            recomputedLon = atan(v_eciPos.y, v_eciPos.x) - u_gmst;
          }
          recomputedLon = mod(recomputedLon + PI, 2.0 * PI) - PI;
          float recomputedFlatX = recomputedLon * u_earthRadius;
          // Wrap to camera center to match vertex shader wrapping
          recomputedFlatX = u_flatMapCenterX + mod(recomputedFlatX - u_flatMapCenterX + mapW * 0.5, mapW) - mapW * 0.5;
          if (abs(v_flatX - recomputedFlatX) > mapW * 0.02) discard;

          // Gradient check: for crossing segments v_flatX changes at ~mapW per
          // screen-segment-length, while ECI position changes smoothly.
          // At high latitudes the natural ratio can reach ~6x (1/cos(lat)), so
          // a threshold of 10x gives safe margin while catching all crossings.
          float flatXRate = fwidth(v_flatX);
          float eciRate = length(vec2(fwidth(v_eciPos.x), fwidth(v_eciPos.y)));
          if (eciRate > 0.0 && flatXRate > eciRate * 10.0) discard;
        }

        fragColor = vec4(vColor[0],vColor[1],vColor[2], vColor[3] * vAlpha);

        ${DepthManager.getLogDepthFragCode()}
      }
      `,
    vert: glsl`#version 300 es
      precision highp float;
    ${WGS84_GLSL}

      in vec4 a_position;

      uniform vec4 u_color;
      uniform mat4 u_mVMatrix;
      uniform mat4 u_pCamMatrix;
      uniform vec3 worldOffset;
      uniform float logDepthBufFC;
      uniform bool u_flatMapMode;
      uniform bool u_ecfMode;
      uniform float u_gmst;
      uniform float u_earthRadius;
      uniform float u_flatMapCenterX;
      uniform bool u_polarViewMode;
      uniform vec3 u_sensorEcef;
      uniform mat3 u_ecefToEnu;
      uniform float u_polarRadius;
      // Anchor-relative orbit strips (see OrbitManager.writePathToGpu_):
      // vertices are stored relative to a float64 anchor so full orbital
      // magnitudes (~42164 km, ~4 m per float32 ULP) never touch float32.
      uniform bool u_anchorMode;
      // (anchor rotated to current ECI) + worldShift, computed in float64 on the
      // CPU each frame; small near the camera target, so float32-exact there.
      uniform vec3 u_anchorLocal;
      // Full-magnitude anchor in the buffer's frame (ECEF in ECF mode, ECI else)
      // for the 2D projections, which need absolute positions reconstructed.
      uniform vec3 u_anchorRawBuf;
      // Full-magnitude anchor rotated to current ECI, for the negative-alpha
      // head vertex (stored relative to the CURRENT-ECI anchor, not the buffer frame).
      uniform vec3 u_anchorRawEci;
      uniform float u_gmstCos;
      uniform float u_gmstSin;

      out vec4 vColor;
      out float vAlpha;
      out vec3 v_eciPos;
      out float v_flatX;
      out float v_polarR;

      // Rotate ECI -> ECEF about Z by -gmst.
      vec3 eciToEcef(vec3 p, float gmst) {
          float c = cos(gmst);
          float s = sin(gmst);
          return vec3(p.x * c + p.y * s, -p.x * s + p.y * c, p.z);
      }

      // Rotate ECEF -> ECI about Z using precomputed cos/sin. GMST in [0, 2pi)
      // quantizes to ~4.8e-7 rad as a float32 uniform - the same order as one
      // frame of Earth rotation at 1x - so passing the raw angle jittered 42164 km
      // ECF lines ~10-30 m/frame. cos/sin are O(1), so float32 resolves them to
      // ~6e-8 and they vary smoothly frame to frame.
      vec3 ecefToEciCS(vec3 p, float c, float s) {
          return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
      }

      void main(void) {
          // Apply offset in world space, then transform
          vec4 worldPosition = u_mVMatrix * vec4(a_position.xyz, 1.0);
          // Absolute position for the 2D projections: anchor-relative orbit strips
          // reconstruct it from the full-magnitude raw anchor (head vertex is
          // relative to the current-ECI anchor, body to the buffer-frame anchor);
          // legacy lines carry absolute vertices and use the world offset.
          vec3 eciPos;
          if (u_anchorMode) {
              eciPos = worldPosition.xyz + (a_position.w < 0.0 ? u_anchorRawEci : u_anchorRawBuf);
          } else {
              eciPos = worldPosition.xyz + worldOffset;
          }
          vec4 position;

          v_eciPos = vec3(0.0);
          v_flatX = 0.0;
          v_polarR = 0.0;

          if (u_flatMapMode) {
              float PI = 3.14159265359;
              float eciDist = length(eciPos);

              // Filter out distant objects
              if (eciDist > 1.0e7) {
                  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
                  vColor = u_color;
                  vAlpha = 0.0;
                  return;
              }

              // In ECF mode the first orbit vertex is patched with the live ECI
              // position (negative alpha flag from OrbitManager) while the rest
              // of the strip is ECEF. Rotate it into ECEF so the whole strip,
              // and the v_eciPos varying the fragment shader interpolates for
              // antimeridian checks, is in one consistent frame. Without this
              // the vertex lands at lon + gmst, drawing a horizontal artifact
              // segment at the satellite's latitude.
              vec3 mapPos = eciPos;
              if (u_ecfMode && a_position.w < 0.0) {
                  mapPos = eciToEcef(eciPos, u_gmst);
              }

              float lon;
              if (u_ecfMode) {
                  lon = atan(mapPos.y, mapPos.x);
              } else {
                  lon = atan(mapPos.y, mapPos.x) - u_gmst;
              }
              lon = mod(lon + PI, 2.0 * PI) - PI;
              float lat = geodeticLatitude(mapPos);
              float alt = eciDist - u_earthRadius;
              // Use a fixed Z offset to ensure lines always render above the Earth surface
              vec3 flatPos = vec3(lon * u_earthRadius, lat * u_earthRadius, 10.0);

              // Wrap X to nearest copy of camera center for seamless scrolling
              float mapW = 2.0 * PI * u_earthRadius;
              flatPos.x = u_flatMapCenterX + mod(flatPos.x - u_flatMapCenterX + mapW * 0.5, mapW) - mapW * 0.5;

              position = u_pCamMatrix * vec4(flatPos, 1.0);

              // Pass ECEF-consistent position and flat X for antimeridian detection
              v_eciPos = mapPos;
              v_flatX = flatPos.x;
          } else if (u_polarViewMode) {
              float PI = 3.14159265359;
              float eciDist = length(eciPos);

              if (eciDist > 1.0e8) {
                  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
                  vColor = u_color;
                  vAlpha = 0.0;
                  v_polarR = 2.0;
                  return;
              }

              // Orbit data is already in ECEF (per-vertex GMST applied in orbit
              // cruncher), except the first vertex, which OrbitManager patches
              // with the live ECI position (negative alpha flag); rotate it.
              vec3 ecef = eciPos;
              if (u_ecfMode && a_position.w < 0.0) {
                  ecef = eciToEcef(eciPos, u_gmst);
              }

              // ECEF to ENU
              vec3 d = ecef - u_sensorEcef;
              vec3 enu = u_ecefToEnu * d;

              // ENU to azimuth/elevation
              float az = atan(enu.x, enu.y);
              float el = atan(enu.z, length(enu.xy));

              // r=0 at zenith, r=1 at horizon, r>1 below horizon
              float r = (PI / 2.0 - el) / (PI / 2.0);
              v_polarR = r;

              vec3 polarPos = vec3(
                  r * sin(az) * u_polarRadius,
                  r * cos(az) * u_polarRadius,
                  0.1
              );

              position = u_pCamMatrix * vec4(polarPos, 1.0);
          } else {
              if (u_anchorMode) {
                  // Anchor-relative orbit strip: vertices are small offsets from a
                  // float64 anchor, so only small vectors pass through float32 here.
                  // ECF bodies rotate the small offset to ECI (the anchor was rotated
                  // in float64 on the CPU); the negative-alpha head vertex is already
                  // a current-ECI offset and skips the rotation. Adding u_anchorLocal
                  // (anchorEciNow + worldShift, float64-computed, near-camera small)
                  // reconstructs the world-shifted position with sub-mm stability -
                  // absolute float32 orbit buffers re-rolled their ~4 m ULP rounding
                  // every frame, which made zoomed-in ECF lines visibly shiver.
                  vec3 p = worldPosition.xyz;
                  if (u_ecfMode && a_position.w >= 0.0) {
                      p = ecefToEciCS(p, u_gmstCos, u_gmstSin);
                  }
                  position = u_pCamMatrix * vec4(p + u_anchorLocal, 1.0);
              } else if (u_ecfMode) {
                  // Legacy absolute ECEF line: rotate to ECI, then apply world offset.
                  vec3 rotated = ecefToEciCS(worldPosition.xyz, u_gmstCos, u_gmstSin);
                  position = u_pCamMatrix * vec4(rotated + worldOffset, 1.0);
              } else {
                  position = u_pCamMatrix * vec4(eciPos, 1.0);
              }
          }

          gl_Position = position;

          ${DepthManager.getLogDepthVertCode()}

          vColor = u_color;
          vAlpha = abs(a_position[3]);
      }
      `,
  };
}

export const lineManagerInstance = new LineManager();
Container.getInstance().registerSingleton(Singletons.LineManager, lineManagerInstance);
