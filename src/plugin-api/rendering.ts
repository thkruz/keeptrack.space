/**
 * `@keeptrack/plugin-api/rendering`: WebGL building blocks for plugins that draw (EXPERIMENTAL).
 *
 * Re-exports of the engine's rendering modules (`Scene`, `DepthManager`, `BufferAttribute`, `WebGlProgramHelper`,
 * `CustomMesh`, the line classes, celestial bodies, shaders and GLSL snippets, `WebWorkerThreadManager`, gl-matrix
 * `mat4` / `vec3`), so
 * `instanceof` and module state stay identical to the app's own. These APIs track the renderer and may change in
 * a minor release: pin an app version if you depend on them.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

export {
  type GenericShapeContext,
  type MeshVariantPack,
  ModelResolver,
  type NamedSpacecraftPattern,
  SatelliteModels,
} from '@app/app/rendering/mesh/model-resolver';
export { OrbitPreview } from '@app/app/rendering/orbit-preview';
export { type CameraViewportRect } from '@app/engine/camera/camera';
export { KEYBOARD_DRIVEN_CAMERA_TYPES } from '@app/engine/camera/camera-type';
export { Scene } from '@app/engine/core/scene';
export { BodyGlyph } from '@app/engine/rendering/body-glyph';
export { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
export { addonColorSchemes } from '@app/engine/rendering/color-scheme-addons';
export { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
export { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
export { DepthManager } from '@app/engine/rendering/depth-manager';
export { type DotsShaderProviderConfig, type DotsShaderSettings, type IDotsShaderProvider } from '@app/engine/rendering/dots-shader-provider';
export { createBodyGlyphLookupGlsl, createDotStyleGlsl, DotStatus } from '@app/engine/rendering/dots-shaders-base';
export { AnalyticMoon, type PlanetMoonSpec } from '@app/engine/rendering/draw-manager/celestial-bodies/analytic-moon';
export { Asteroid } from '@app/engine/rendering/draw-manager/celestial-bodies/asteroid';
export {
  isBodyRegistered,
  RegisteredBodyKind,
  registerBodyProvider,
  registerDustField,
} from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
export { CelestialBody, PlanetColors } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
export { GalileanMoon, type GalileanMoonSpec } from '@app/engine/rendering/draw-manager/celestial-bodies/galilean-moon';
export { PlanetMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon';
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
export { ConeMesh } from '@app/engine/rendering/draw-manager/cone-mesh';
export { covarianceDisplayRadii, ricSigmasFromCovarianceMatrix } from '@app/engine/rendering/draw-manager/covariance-radii';
export { CustomMesh } from '@app/engine/rendering/draw-manager/custom-mesh';
export {
  Earth,
  type EarthAtmosphereBindContext,
  type EarthAtmosphereRenderHook,
  type EarthCloudLayerContext,
  type EarthCloudLayerHook,
} from '@app/engine/rendering/draw-manager/earth';
export {
  AtmosphereSettings,
  EarthBumpTextureQuality,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthSpecTextureQuality,
  EarthTextureStyle,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
export { type EarthSurfaceDrawContext, type EarthSurfaceOverlay } from '@app/engine/rendering/draw-manager/earth-surface-layers';
export { FrustumMesh, type FrustumSettings } from '@app/engine/rendering/draw-manager/frustum-mesh';
export { GodraySamples } from '@app/engine/rendering/draw-manager/godray-samples';
export { NIGHT_AS_DAY_GLSL, NIGHT_AS_DAY_SUN_COSINE } from '@app/engine/rendering/draw-manager/night-as-day';
export { PAINTED_CLOUDS_GLSL, paintedCloudOpacity } from '@app/engine/rendering/draw-manager/painted-clouds-glsl';
export { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
export { MilkyWayTextureQuality } from '@app/engine/rendering/draw-manager/skybox-sphere';
export { type SwathParams } from '@app/engine/rendering/draw-manager/swath-mesh-factory';
export { type IrregularBodyShape } from '@app/engine/rendering/irregular-body-shape';
export { Line, LineColors, type LineDrawContext } from '@app/engine/rendering/line-manager/line';
export { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
export { SatToRefLine } from '@app/engine/rendering/line-manager/sat-to-ref-line';
export { SensorToMoonLine } from '@app/engine/rendering/line-manager/sensor-to-moon-line';
export { SensorToSatLine } from '@app/engine/rendering/line-manager/sensor-to-sat-line';
export { SensorToSunLine } from '@app/engine/rendering/line-manager/sensor-to-sun-line';
export { SurfaceLine } from '@app/engine/rendering/line-manager/surface-line';
export { Mesh } from '@app/engine/rendering/mesh';
export { type SceneryTargetHook, type SceneryTargetSettings } from '@app/engine/rendering/scenery-target';
export { ShaderMaterial } from '@app/engine/rendering/shader-material';
export { WGS84_GLSL } from '@app/engine/rendering/shaders/wgs84-glsl';
export { getTextureStatuses, type TextureStatus } from '@app/engine/rendering/texture-load-registry';
export { ViewportLayout } from '@app/engine/rendering/viewport-manager';
export { WebGlProgramHelper } from '@app/engine/rendering/webgl-program';
export { FrameProfiler, type FrameTagStat, type ProfilerSnapshot, type StageStat } from '@app/engine/utils/frame-profiler';
export { getTopChromeBottom } from '@app/engine/utils/top-chrome';
/**
 * The engine's matrix and vector maths (gl-matrix 3). `CustomMesh` subclasses own a `mvMatrix_: mat4` and a
 * `Mesh`'s `geometry.localMvMatrix` is a `mat4`; plugins may not import gl-matrix directly, so transform them with
 * these (e.g. `mat4.lookAt(mesh.geometry.localMvMatrix, eye, center, up)`, which replaces the removed
 * `BufferGeometry.lookAt()`). `mat4` and `vec3` are both the function namespaces and the array types.
 */
export { mat4, vec3 } from 'gl-matrix';
export type { ColorSchemeService, DotsService, HoverService, LineService, OrbitService, RendererService, SoundService } from './services';
/** Register a dots shader provider; returns a Disposable. */
export { registerDotsShaderProvider } from './services-runtime';
export { type ViewportControl, ViewportManager, type ViewportPaneView } from './viewports';
