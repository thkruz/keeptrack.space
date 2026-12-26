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
import { SolarBody } from '@app/engine/core/interfaces';
import { ChebyshevInterpolator } from '@ootk/src/interpolator/ChebyshevInterpolator';
import { DEG2RAD, type EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, SpaceObjectType, TemeVec3, Vector3D } from '@ootk/src/main';
import { KM_PER_AU } from 'astronomy-engine';
import { PlanetColors } from './celestial-body';
import { DwarfPlanet } from './dwarf-planet';
import type { BodyAttitude } from './planet-orientation';
import { plutoChebyshevCoeffs } from './pluto-chebyshev';

export enum CharonTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

/**
 * Charon's circle around Pluto, fitted to JPL Horizons (901 seen from 999, 572 dates in UT from 1990 to 2047): never more
 * than 8 km off, and 5 km on average. A circle cannot do much better. Angles in degrees, J2000 frame; the angle in the
 * orbit starts at right ascension `poleRa` + 90.
 */
const ORBIT = { radiusKm: 19595.8, poleRa: 133.0084, poleDec: -6.2445, angleAtJ2000: 304.1226, perDay: 56.36253057 };
const J2000_POSIX = Date.UTC(2000, 0, 1, 11, 58, 55, 816) / 1000;

/** Pluto's path plus the circle: the 5-year polynomials of the ephemeris cannot follow an orbit of 6.4 days. */
class CharonInterpolator extends ChebyshevInterpolator {
  interpolate(epoch: EpochUTC): J2000 | null {
    const pluto = super.interpolate(epoch);

    if (!pluto) {
      return null;
    }

    const [ra, dec] = [ORBIT.poleRa * DEG2RAD, ORBIT.poleDec * DEG2RAD];
    const angle = (ORBIT.angleAtJ2000 + (ORBIT.perDay * (epoch.posix - J2000_POSIX)) / 86400) * DEG2RAD;
    const speed = (ORBIT.radiusKm * ORBIT.perDay * DEG2RAD) / 86400;
    const node = [-Math.sin(ra), Math.cos(ra), 0];
    const quarter = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
    const { position: p, velocity: v } = pluto;
    const position = [p.x, p.y, p.z].map((c, i) => c + ORBIT.radiusKm * (node[i] * Math.cos(angle) + quarter[i] * Math.sin(angle)));
    const velocity = [v.x, v.y, v.z].map((c, i) => c + speed * (quarter[i] * Math.cos(angle) - node[i] * Math.sin(angle)));

    return new J2000(
      epoch,
      new Vector3D(...(position as [Kilometers, Kilometers, Kilometers])),
      new Vector3D(...(velocity as [KilometersPerSecond, KilometersPerSecond, KilometersPerSecond]))
    );
  }
}

/**
 * Charon is carried as Pluto's moon: it declares a `parentBody`, wears the moon glyph, and the
 * menu nests it under Pluto. Its position is Pluto's plus a circular orbit
 * (see `CharonInterpolator`) rather than an entry of the planet-moon catalog.
 */
export class Charon extends DwarfPlanet {
  readonly RADIUS = 606;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (247.94 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = (39.482 * KM_PER_AU) as Kilometers;
  type: SpaceObjectType = SpaceObjectType.MOON;
  parentBody = SolarBody.Pluto;
  /** Mean Pluto-Charon center-to-center separation. */
  semiMajorAxisKm = 19596 as Kilometers;
  eci: TemeVec3;
  color = PlanetColors.CHARON;
  textureQuality: CharonTextureQuality = CharonTextureQuality.POTATO;
  protected interpolator_ = new CharonInterpolator(plutoChebyshevCoeffs);
  /** Every frame, like Pluto, so that neither is drawn at an older moment than the other. */
  protected minimumPositionUpdateIntervalMs_ = 0;

  getName(): SolarBody {
    return 'Charon' as SolarBody;
  }

  /**
   * Charon draws as a mesh beside Pluto (see `BINARY_COMPANIONS_` in planet-moon-systems.ts),
   * so its dot follows the same rule as a catalog moon's: hidden and unpickable while the
   * mesh is doing the job or once it collapses onto Pluto's pixel.
   */
  update(simTime: Date): void {
    super.update(simTime);
    if (this.isLoaded_) {
      this.updateDotVisibility_();
    }
  }
  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/charon-nh${this.textureQuality}.webp`;
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  protected get isStreamedMapGray_(): boolean {
    return true;
  }

  /** The New Horizons pictures have light and shadow of their own. */
  protected readonly reliefHeightKm_ = 0.2;

  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/charon-nh-slopes.webp`;
  }

  /** WGCCRE 2015 report. Longitude 0 faces Pluto. */
  protected get attitude(): BodyAttitude {
    return { poleRaDeg: 132.993, poleDecDeg: -6.163, primeMeridianDeg: 122.695, spinDegPerDay: 56.3625225 };
  }

  useHighestQualityTexture(): void {
    this.textureQuality = CharonTextureQuality.ULTRA;
    this.loadTexture();
  }
}
