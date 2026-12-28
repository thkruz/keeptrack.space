/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { settingsManager } from '@app/engine/core/engine-settings';
import { rgbaArray, SolarBody } from '@app/engine/core/interfaces';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { IrregularBodyShape } from '@app/engine/rendering/irregular-body-shape';
import { Seconds } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import type { PlanetAtmosphereSettings } from './celestial-body';
import { PlanetAtmosphere } from './planet-atmosphere';
import { PlanetMoon } from './planet-moon';
import { MoonElements, moonCentricPositionJ2000, orbitalPeriodSec } from './planet-moon-elements';

/**
 * Everything that distinguishes one moon from another apart from its orbit. Kept as data so
 * the nineteen moons are one readable table (`planet-moon-catalog.ts`) rather than nineteen
 * near-identical classes.
 */
export interface PlanetMoonSpec {
  name: SolarBody;
  parent: SolarBody;
  /** Mean radius, km (JPL). Drives zoom limits, the orbit-path fade and the dot handover. */
  radiusKm: number;
  /** Dot and orbit-ring color. */
  color: rgbaArray;
  /**
   * Texture basename under `public/textures/`. The 512 tier loads at boot and
   * {@link PlanetMoon.useHighestQualityTexture} swaps in {@link highQualityTier} once the
   * camera centers on the body.
   */
  texture: string;
  /** Suffix of the largest texture shipped for this moon, e.g. `4k`. */
  highQualityTier: string;
  /** `jpg` when left out. */
  textureFormat?: 'jpg' | 'webp';
  /** True when the map can be streamed in more detail. */
  hasTiles?: boolean;
  /** For a picture of slopes `<texture>-slopes.webp`: how strongly it shows. At the default relief setting of 2.5, 0.4 is as high as life. */
  relief?: number;
  /**
   * RGB multiplier applied to the texture in the fragment shader.
   *
   * Most of these maps are monochrome because that is how the mission flew: Cassini ISS
   * imaged Titan through a haze-penetrating filter, Voyager imaged the Uranian moons in
   * clear light. Rendering that data raw makes Titan a grey ball, which is wrong about the
   * one thing everybody knows about Titan. The tint restores each body's measured colour
   * without pretending the map itself carries it. Omit (or [1,1,1]) where the source is
   * already colour.
   */
  tint?: [number, number, number];
  /** Air around the moon. Of all moons, only Titan has enough to see. */
  air?: PlanetAtmosphereSettings;
  /** Procedural irregular shape, for the moons too small to be round. */
  shape?: IrregularBodyShape;
  /**
   * Rotation about the spin axis applied after the tidal lock, radians. Aligns the
   * texture's prime meridian with the sub-planet point of an irregular shape model.
   */
  primeMeridianOffsetRad?: number;
}

/** Texture tier loaded at boot for every moon. Small enough that nineteen of them are free. */
const DEFAULT_TEXTURE_TIER = '512';

/**
 * A moon whose position comes from a fitted secular element set
 * ({@link moonCentricPositionJ2000}) rather than from an ephemeris library.
 *
 * This covers everything except Jupiter's Galileans, which astronomy-engine already models
 * far better than a mean-element fit can - see `GalileanMoon`.
 */
export class AnalyticMoon extends PlanetMoon {
  /*
   * `declare` on the inherited fields: they are set from the spec in the constructor, so
   * re-declaring them for real would emit a field initializer that shadows the base.
   */
  declare readonly RADIUS: number;
  declare orbitalPeriod: Seconds;
  declare color: rgbaArray;
  declare protected readonly shape?: IrregularBodyShape;
  declare protected readonly reliefHeightKm_: number;
  declare protected readonly primeMeridianOffsetRad: number;
  readonly parentBody: SolarBody;
  readonly semiMajorAxisKm: number;
  readonly elements: MoonElements;

  private readonly name_: SolarBody;
  private readonly textureBase_: string;
  private readonly textureFormat_: 'jpg' | 'webp';
  private readonly highQualityTier_: string;
  private readonly hasTiles_: boolean;
  private readonly atmosphere_: PlanetAtmosphere | null;
  private textureTier_ = DEFAULT_TEXTURE_TIER;

  constructor(spec: PlanetMoonSpec, elements: MoonElements) {
    super();
    this.name_ = spec.name;
    this.parentBody = spec.parent;
    this.RADIUS = spec.radiusKm;
    this.color = spec.color;
    this.textureBase_ = spec.texture;
    this.textureFormat_ = spec.textureFormat ?? 'jpg';
    this.highQualityTier_ = spec.highQualityTier;
    this.shape = spec.shape;
    this.hasTiles_ = spec.hasTiles ?? false;
    this.reliefHeightKm_ = spec.relief ?? 0;
    this.primeMeridianOffsetRad = spec.primeMeridianOffsetRad ?? 0;
    this.tintColor = spec.tint ?? [1, 1, 1];
    this.atmosphere_ = spec.air ? new PlanetAtmosphere(this, spec.air) : null;
    this.elements = elements;
    this.semiMajorAxisKm = elements.semiMajorAxisKm;
    this.orbitalPeriod = orbitalPeriodSec(elements) as Seconds;
  }

  async init(graphics: GraphicsDevice): Promise<void> {
    await super.init(graphics);
    if (this.isLoaded_) {
      await this.atmosphere_?.init();
    }
  }

  drawTranslucent(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null): void {
    this.atmosphere_?.draw(sunPosition, tgtBuffer);
  }

  protected parentCentricPositionJ2000(simTime: Date): [number, number, number] {
    return moonCentricPositionJ2000(this.elements, simTime);
  }

  protected get canStreamMap_(): boolean {
    return this.hasTiles_;
  }

  protected get hasSlopeMap_(): boolean {
    return this.reliefHeightKm_ > 0;
  }

  protected getBumpTexturePath_(): string | null {
    return this.hasSlopeMap_ ? `${settingsManager.installDirectory}textures/${this.textureBase_}-slopes.webp` : null;
  }

  getName(): SolarBody {
    return this.name_;
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/${this.textureBase_}${this.textureTier_}.${this.textureFormat_}`;
  }

  useHighestQualityTexture(): void {
    if (this.textureTier_ === this.highQualityTier_) {
      return;
    }
    this.textureTier_ = this.highQualityTier_;
    this.loadTexture();
  }
}
