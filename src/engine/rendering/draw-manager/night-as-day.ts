/**
 * Night-as-day lighting rule, shared by every Earth surface and atmosphere shader.
 *
 * Turning the night off lights every point as if the Sun stood at least
 * {@link NIGHT_AS_DAY_SUN_ELEVATION_DEG} above the horizon there. Per point the Sun cosine c (the cosine
 * of the Sun's angle from the local zenith, i.e. the sine of its elevation) becomes
 *
 *   max(c, floor)
 *
 * with floor = sin(45 degrees). Where the real Sun is higher than 45 degrees the day side is unchanged;
 * below that the surface is lit evenly, so there is no dim band near the old terminator.
 */

/** Elevation of the virtual Sun over every point whose real Sun is lower. */
export const NIGHT_AS_DAY_SUN_ELEVATION_DEG = 45;

/** The virtual Sun's cosine from the local zenith, sin(elevation). Also the `minSunCosine` the atmosphere hook receives. */
export const NIGHT_AS_DAY_SUN_COSINE = Math.sin((NIGHT_AS_DAY_SUN_ELEVATION_DEG * Math.PI) / 180);

/**
 * CPU mirror of the GLSL `nightAsDaySun`. `floorCos` of 0 (or less) means the rule is off and the real
 * cosine, negative values included, is returned unchanged.
 */
export const nightAsDaySunCosine = (cosine: number, floorCos: number): number => {
  if (floorCos <= 0) {
    return cosine;
  }

  return Math.max(cosine, floorCos);
};
