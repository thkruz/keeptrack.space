import { isOemObject, OemObject } from '@app/engine/objects/oem-object';

/* eslint-disable max-depth */
/* eslint-disable complexity */
/* eslint-disable camelcase */

import { Singletons, SolarBody } from '@app/engine/core/interfaces';
import { MissileObject } from '@app/engine/objects/MissileObject';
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
import { EARTH_OBLIQUITY_RADIANS } from '../utils/constants';
import { CounterStage, FrameProfiler } from '../utils/frame-profiler';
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
import type { LineLayer } from './three/line-layer';
import { getLineLayer } from './three/lines';

export class LineManager {
  /** World offset applied to the current line pass (zero in 2D projections); set in {@link setThreeView}. */
  passWorldOffset: [number, number, number] = [0, 0, 0];
  /**
   * World offset for camera-anchored lines (celestial-sphere geometry like
   * constellation figures, which must never parallax). Equals the camera
   * position in the render frame, or {@link passWorldOffset} in 2D projections
   * where anchoring is meaningless.
   */
  cameraAnchorWorldOffset: [number, number, number] = [0, 0, 0];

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

  /**
   * Gives a line from `createOrbitPath` new points and keeps its color, place in the list and drawing order. The number
   * of points may change. Returns false, and changes nothing, for another kind of line, a removed line or an empty path.
   */
  updateOrbitPath(line: Line | null, path: vec3[] | vec4[]): boolean {
    if (!(line instanceof OrbitPathLine) || line.isGarbage || !this.lines.includes(line) || !path || path.length === 0) {
      return false;
    }

    line.updateVertBuf(path);

    return true;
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

  createSensorToRae(sensor: DetailedSensor | null, rae: RaeVec3, color?: vec4): Line | null {
    if (!sensor) {
      return null;
    }

    const line = new SensorToRaeLine(sensor, rae, color);

    this.add(line);

    return line;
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

  draw(_projectionCameraMatrix: mat4): void {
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
    }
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

  /** Tells three.js how the current view shows lines. */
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

  update(): void {
    for (const line of this.lines) {
      line.update();
    }
  }

  init() {
    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      const camType = ServiceLocator.getMainCamera().cameraType;

      if (sat && camType !== CameraType.POLAR_VIEW && camType !== CameraType.PLANETARIUM && camType !== CameraType.ASTRONOMY) {
        const sensor = ServiceLocator.getSensorManager().getSensor();

        this.createSensorToSatFovAndSelectedOnly(sensor, sat as Satellite);
      }
    });
  }
}

export const lineManagerInstance = new LineManager();
Container.getInstance().registerSingleton(Singletons.LineManager, lineManagerInstance);
