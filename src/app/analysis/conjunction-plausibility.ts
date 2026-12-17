/** Earth's gravitational parameter, km^3/s^2 (same value as ootk's earthGravityParam). */
const MU_EARTH_KM3_S2 = 398600.4415;
/** Smallest geocentric radius of a state that can be a real object in orbit: the Earth's equatorial radius less a decay margin, km. */
const MIN_ORBIT_RADIUS_KM = 6000;

interface StateLike {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
}

/**
 * True when a propagated two-body state can belong to an object bound to the Earth: finite, outside the
 * Earth, and slower than the escape speed at its radius (sqrt(2 mu / r)).
 *
 * A TLE that is months stale with a large drag term decays; SGP4 then returns a state that is not a
 * trajectory at all (observed: 105,600 km/s at 6,925 km radius for a 2025-12-28 element set propagated to
 * 2026-10-27). Reporting that as a conjunction with a relative velocity of 105,577 km/s ranks it High.
 */
export const isBoundOrbitState = (state: StateLike): boolean => {
  const { x, y, z } = state.position;
  const r = Math.hypot(x, y, z);
  const v = Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z);

  if (!Number.isFinite(r) || !Number.isFinite(v) || r < MIN_ORBIT_RADIUS_KM) {
    return false;
  }

  return v <= Math.sqrt((2 * MU_EARTH_KM3_S2) / r);
};

/** True when both objects of a conjunction event have physical states at TCA (a state the event does not carry is not judged). */
export const isPlausibleConjunction = (event: { primaryState?: StateLike; secondaryState?: StateLike }): boolean =>
  (!event.primaryState || isBoundOrbitState(event.primaryState)) && (!event.secondaryState || isBoundOrbitState(event.secondaryState));
