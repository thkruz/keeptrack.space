/**
 * The line overlay as plugins see it: handles to lines the host draws, with no drawing code, GL context or line
 * manager in their types. A plugin creates a line with a constructor or a `LineService` command and the host draws it;
 * a plugin cannot supply its own `draw`. (`LineManager.add` refuses a line class the host did not define and
 * a line whose `draw` was replaced on the instance is skipped.) First-party plugins that need real drawing use the
 * graphics commands on `@keeptrack/plugin-api/internal`.
 */

import type { LineHandle, LineHandleDescription } from '@app/engine/rendering/line-manager/line';
import { LineColors as HostLineColors } from '@app/engine/rendering/line-manager/line';
import { RefToRefLine as HostRefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import { SatToRefLine as HostSatToRefLine } from '@app/engine/rendering/line-manager/sat-to-ref-line';
import { SensorToMoonLine as HostSensorToMoonLine } from '@app/engine/rendering/line-manager/sensor-to-moon-line';
import { SensorToSatLine as HostSensorToSatLine } from '@app/engine/rendering/line-manager/sensor-to-sat-line';
import { SensorToSunLine as HostSensorToSunLine } from '@app/engine/rendering/line-manager/sensor-to-sun-line';
import { SurfaceLine as HostSurfaceLine } from '@app/engine/rendering/line-manager/surface-line';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { Satellite } from '@ootk/src/main';
import type { PluginVec3, PluginVec4 } from './math-types';

/** A line colour as red, green, blue, alpha in 0..1. */
export type PluginLineColor = [number, number, number, number];

/** Named line colours. */
export const LineColors = HostLineColors as unknown as Readonly<
  Record<'RED' | 'ORANGE' | 'YELLOW' | 'GREEN' | 'BLUE' | 'CYAN' | 'PURPLE' | 'WHITE' | 'GRAY' | 'BROWN', PluginLineColor>
>;

/** What the line-management UI shows for a line. */
export type PluginLineDescription = LineHandleDescription;

/** A line the host draws. */
export type Line = LineHandle;

export interface RefToRefLine extends Line {
  color: PluginLineColor;
}

export interface SatToRefLine extends Line {
  readonly sat: Satellite;
}

export interface SensorToSatLine extends Line {
  readonly sat: Satellite;
  readonly sensor: DetailedSensor;
  setDrawFovOnly(drawFovOnly: boolean): void;
  setDrawSelectedOnly(drawSelectedOnly: boolean): void;
}

export type SensorToSunLine = Line;
export type SensorToMoonLine = Line;

/** A point on the Earth's surface in degrees. */
export interface SurfacePoint {
  lat: number;
  lon: number;
}

/** Fill for a surface line: the outline is `strips[0]`, triangles fan out from `center`. */
export interface SurfaceFill {
  center: SurfacePoint;
  alphaScale?: number;
}

export interface SurfaceLine extends Line {
  readonly fillVertexCount: number;
  setColor(color: PluginLineColor): void;
  setStrips(strips: SurfacePoint[][], dashed: boolean, fill?: SurfaceFill): void;
}

/** Test a line with `instanceof`; the value cannot be constructed or extended. */
export const SensorToSatLine = HostSensorToSatLine as unknown as (abstract new (...args: never[]) => SensorToSatLine) & { readonly prototype: SensorToSatLine };
export const SensorToSunLine = HostSensorToSunLine as unknown as (abstract new (...args: never[]) => SensorToSunLine) & { readonly prototype: SensorToSunLine };
export const SensorToMoonLine = HostSensorToMoonLine as unknown as (abstract new (...args: never[]) => SensorToMoonLine) & { readonly prototype: SensorToMoonLine };
export const RefToRefLine = HostRefToRefLine as unknown as { new (ref1: PluginVec3, ref2: PluginVec3, color: PluginVec4): RefToRefLine; readonly prototype: RefToRefLine };
export const SatToRefLine = HostSatToRefLine as unknown as { new (sat: Satellite, ref2: PluginVec3, color: PluginVec4): SatToRefLine; readonly prototype: SatToRefLine };
export const SurfaceLine = HostSurfaceLine as unknown as {
  new (strips: SurfacePoint[][], color: PluginLineColor, dashed: boolean, fill?: SurfaceFill): SurfaceLine;
  readonly prototype: SurfaceLine;
  toEcef(p: SurfacePoint, liftKm?: number): [number, number, number];
};
