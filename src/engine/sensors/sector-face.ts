/**
 * The azimuth, elevation and range limits of one radar face, tested in one place for the live view, the pass tools and
 * their workers, so they cannot disagree.
 */

/** An azimuth window whose start is above its end runs through north. */
const isAzInWindow = (az: number, min: number, max: number): boolean => (min > max ? az >= min || az <= max : az >= min && az <= max);

/**
 * Is a look angle inside one face? A maximum elevation above 90 degrees means that the face leans back past the zenith:
 * with 105, it also sees the opposite azimuths from 75 degrees up. A face with a missing limit sees nothing.
 */
// biome-ignore lint/complexity/useMaxParams: plain numbers keep this allocation free; it runs for every object on every update
export const isInSectorFace = (az: number, el: number, rng: number, minAz: number, maxAz: number, minEl: number, maxEl: number, minRng: number, maxRng: number): boolean => {
  if (!(rng >= minRng && rng <= maxRng)) {
    return false;
  }

  if (el >= minEl && el <= maxEl && isAzInWindow(az, minAz, maxAz)) {
    return true;
  }

  return maxEl > 90 && el >= minEl && el >= 180 - maxEl && isAzInWindow((az + 180) % 360, minAz, maxAz);
};
