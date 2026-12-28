import type { CameraViewportRect as EngineCameraViewportRect } from '@app/engine/camera/camera';
import { PlanetColors as EnginePlanetColors } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import type { SwathParams as EngineSwathParams } from '@app/engine/rendering/draw-manager/swath-mesh-factory';
import type { LayoutInsets as EngineLayoutInsets, ViewportLayout as EngineViewportLayout } from '@app/engine/rendering/viewport';

/**
 * Types the rendering and viewport entries own, so a plugin's compile does not load the renderer, the camera or the
 * body classes. Each one is checked against the engine type it mirrors at the bottom of this file.
 */

/** A pane rectangle in drawing-buffer pixels. */
export interface CameraViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Screen regions occluded by chrome UI, in canvas pixels. */
export interface LayoutInsets {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** How the render panes are arranged. */
export const ViewportLayout = {
  SINGLE: 'single',
  SPLIT_HORIZONTAL: 'split-h',
  PIP: 'pip',
  QUAD: 'quad',
} as const;
export type ViewportLayout = (typeof ViewportLayout)[keyof typeof ViewportLayout];

/** Drawing parameters of the satellite swath layer. */
export interface SwathParams {
  /** Full nadir field of view. */
  fovDeg: number;
  /** Constant ground width (km) for a width-mode swath; omit for a fixed-FOV sensor. */
  swathKm?: number;
  /** Maximum off-nadir tilt; 0 disables the field of regard. */
  maxOffNadirDeg: number;
  /** Minimum Sun elevation at the sub-point for a sample to count as lit. */
  minSunElevDeg: number;
  /** Hide unlit runs instead of dimming them. */
  isDaylightOnly: boolean;
}

/** Names in the planet colour table. */
export type PlanetColorName =
  | 'MERCURY'
  | 'VENUS'
  | 'EARTH'
  | 'MOON'
  | 'MARS'
  | 'JUPITER'
  | 'SATURN'
  | 'URANUS'
  | 'NEPTUNE'
  | 'PLUTO'
  | 'MAKEMAKE'
  | 'CERES'
  | 'HAUMEA'
  | 'ERIS'
  | 'SEDNA'
  | 'QUAOAR'
  | 'ORCUS'
  | 'GONGGONG'
  | 'CHARON'
  | 'VESTA'
  | 'PALLAS'
  | 'JUNO'
  | 'HYGIEA'
  | 'IO'
  | 'EUROPA'
  | 'GANYMEDE'
  | 'CALLISTO'
  | 'MIMAS'
  | 'ENCELADUS'
  | 'TETHYS'
  | 'DIONE'
  | 'RHEA'
  | 'TITAN'
  | 'IAPETUS'
  | 'MIRANDA'
  | 'ARIEL'
  | 'UMBRIEL'
  | 'TITANIA'
  | 'OBERON'
  | 'TRITON'
  | 'VOYAGER1'
  | 'VOYAGER2'
  | 'PIONEER10'
  | 'PIONEER11'
  | 'NEWHORIZONS';

/** Default RGBA tint per body (each value is [r, g, b, a] in 0..1). */
export const PlanetColors: Readonly<Record<PlanetColorName, [number, number, number, number]>> = EnginePlanetColors;

// Compile-time checks that the owned types still match the engine types they stand for.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assertSame_ = <_T extends true>(): void => undefined;

assertSame_<Same<CameraViewportRect, EngineCameraViewportRect>>();
assertSame_<Same<LayoutInsets, EngineLayoutInsets>>();
assertSame_<Same<`${EngineViewportLayout}`, ViewportLayout>>();
assertSame_<Same<SwathParams, EngineSwathParams>>();
assertSame_<Same<PlanetColorName, keyof typeof EnginePlanetColors>>();
