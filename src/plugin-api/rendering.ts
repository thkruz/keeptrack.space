/**
 * `@keeptrack/plugin-api/rendering`: rendering services and building blocks that carry no WebGL context (EXPERIMENTAL).
 *
 * Exposes line handles, celestial body specifications, camera and viewport types.
 * Three.js manages the drawing targets. First-party scenery hooks live in @keeptrack/plugin-api/internal.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

// Load order: the celestial bodies must evaluate before the model resolver (a module cycle otherwise leaves CelestialBody undefined).
import '@app/engine/rendering/draw-manager/celestial-bodies/analytic-moon';

export { type GenericShapeContext, type MeshVariantPack, ModelResolver, type NamedSpacecraftPattern, SatelliteModels } from '@app/app/rendering/mesh/model-resolver';
export { OrbitPreview } from '@app/app/rendering/orbit-preview';
export { KEYBOARD_DRIVEN_CAMERA_TYPES } from '@app/engine/camera/camera-type';
export { BodyGlyph } from '@app/engine/rendering/body-glyph';
export { addonColorSchemes } from '@app/engine/rendering/color-scheme-addons';
export { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
export { DotStatus } from '@app/engine/rendering/dot-style';
export { type PlanetMoonSpec } from '@app/engine/rendering/draw-manager/celestial-bodies/analytic-moon';
export { isBodyRegistered, RegisteredBodyKind } from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
export { type GalileanMoonSpec } from '@app/engine/rendering/draw-manager/celestial-bodies/galilean-moon';
export { type MoonElements } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-elements';
export {
  allPlanetMoons,
  isInPlanetSystem,
  PLANET_SYSTEM_MOONS,
  parentPlanetOf,
  registerPlanetSystem,
} from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
export { cloudEvolutionPhase } from '@app/engine/rendering/draw-manager/cloud-evolution';
export { CLOUD_MAX_OPACITY } from '@app/engine/rendering/draw-manager/cloud-visibility';
export { covarianceDisplayRadii, ricSigmasFromCovarianceMatrix } from '@app/engine/rendering/draw-manager/covariance-radii';
export {
  AtmosphereSettings,
  EarthBumpTextureQuality,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthSpecTextureQuality,
  EarthTextureStyle,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
export { GodraySamples } from '@app/engine/rendering/draw-manager/godray-samples';
export { NIGHT_AS_DAY_SUN_COSINE } from '@app/engine/rendering/draw-manager/night-as-day';
export { paintedCloudOpacity } from '@app/engine/rendering/draw-manager/painted-cloud-opacity';
export { MilkyWayTextureQuality } from '@app/engine/rendering/draw-manager/skybox-sphere';
export { type IrregularBodyShape } from '@app/engine/rendering/irregular-body-shape';
export { getTextureStatuses, type TextureStatus } from '@app/engine/rendering/texture-load-registry';
export { FrameProfiler, type FrameTagStat, type ProfilerSnapshot, type StageStat } from '@app/engine/utils/frame-profiler';
export { getTopChromeBottom } from '@app/engine/utils/top-chrome';
export {
  type Line,
  LineColors,
  type PluginLineColor,
  type PluginLineDescription,
  RefToRefLine,
  SatToRefLine,
  SensorToMoonLine,
  SensorToSatLine,
  SensorToSunLine,
  type SurfaceFill,
  SurfaceLine,
  type SurfacePoint,
} from './line-types';
export type { IndexedNumbers, PluginMat4, PluginVec3, PluginVec4 } from './math-types';
export { type CameraViewportRect, PlanetColors, type SwathParams, ViewportLayout } from './rendering-types';
export type { ColorSchemeService, DotsService, HoverService, LineService, OrbitService, ReadonlyFloat32Array, ReadonlyInt8Array, RendererService, SoundService } from './services';
export { type ViewportControl, ViewportManager, type ViewportPaneView } from './viewports';
