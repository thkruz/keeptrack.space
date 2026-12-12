/**
 * Great-circle coordinate sampling shared by Missile (missile-math) and MissileSimulation.
 * The two callers differ in earth radius, the longitude wrap limit and the GoalDistance
 * seed, so those are parameters and are never unified here.
 */

interface LongitudeBuckets_ {
  lat: [number[], number[], number[]];
  lon: [number[], number[], number[]];
}

/** Wrap a longitude difference into range; NaN when it matches none of the three cases (as the unset value did). */
export function wrapLambda12(delta: number, limit: number): number {
  let lambda12 = Number.NaN;

  if (delta >= -limit && delta <= limit) {
    lambda12 = delta;
  }
  if (delta > limit) {
    lambda12 = delta - 2 * Math.PI;
  }
  if (delta < -limit) {
    lambda12 = delta + 2 * Math.PI;
  }

  return lambda12;
}

/** File a sample into the in-range, wrapped-east or wrapped-west bucket by its longitude. */
function bucketCoordinateSample_(buckets: LongitudeBuckets_, Lambda: number, Phi: number): void {
  if (Lambda >= -180 && Lambda <= 180) {
    buckets.lon[0].push(Lambda);
    buckets.lat[0].push(Phi);
  } else if (Lambda < -180) {
    buckets.lon[2].push(Lambda + 360);
    buckets.lat[2].push(Phi);
  } else if (Lambda > 180) {
    buckets.lon[1].push(Lambda - 360);
    buckets.lat[1].push(Phi);
  }
}

function flattenBuckets_(lists: [number[], number[], number[]]): number[] {
  return [...lists[0], ...lists[1], ...lists[2]];
}

export type GreatCircleResult = [number[], number[], number, number, number[], number];

/**
 * Sample 2401 points along the great circle between two lat/lon points (degrees).
 * @param r Earth radius in meters
 * @param wrapLimit limit passed to wrapLambda12 (the callers historically differ: 180 vs Math.PI)
 * @param goalDistanceSeed GoalDistance value before the i === 2000 sample (undefined or 0 by caller)
 */
export function greatCircleCoordinates(
  CurrentLatitude: number,
  CurrentLongitude: number,
  TargetLatitude: number,
  TargetLongitude: number,
  r: number,
  wrapLimit: number,
  goalDistanceSeed: number | undefined
): GreatCircleResult {
  const Phi1 = (CurrentLatitude * Math.PI) / 180;
  const Lambda1 = (CurrentLongitude * Math.PI) / 180;
  const Phi2 = (TargetLatitude * Math.PI) / 180;
  const Lambda2 = (TargetLongitude * Math.PI) / 180;
  const Lambda12 = wrapLambda12(Lambda2 - Lambda1, wrapLimit);

  const Alpha1 = Math.atan2(Math.sin(Lambda12), Math.cos(Phi1) * Math.tan(Phi2) - Math.sin(Phi1) * Math.cos(Lambda12));
  const DeltaTheta12 = Math.acos(Math.sin(Phi1) * Math.sin(Phi2) + Math.cos(Phi1) * Math.cos(Phi2) * Math.cos(Lambda12));
  const ArcLength = DeltaTheta12 * r;
  const Alphao = Math.asin(Math.sin(Alpha1) * Math.cos(Phi1));
  const DeltaSigma01 = Math.atan2(Math.tan(Phi1), Math.cos(Alpha1));
  const DeltaSigma02 = DeltaSigma01 + DeltaTheta12;
  const Lambda01 = Math.atan2(Math.sin(Alphao) * Math.sin(DeltaSigma01), Math.cos(DeltaSigma01));
  const Lambdao = Lambda1 - Lambda01;
  const buckets: LongitudeBuckets_ = { lat: [[], [], []], lon: [[], [], []] };
  const EstDistanceList: number[] = [];
  let GoalDistance = goalDistanceSeed;

  for (let i = 0; i <= 2400; i++) {
    const Sigma = DeltaSigma01 + (i * (DeltaSigma02 - DeltaSigma01)) / 2000;
    const Phi = (Math.asin(Math.cos(Alphao) * Math.sin(Sigma)) * 180) / Math.PI;
    const Lambda = ((Lambdao + Math.atan2(Math.sin(Alphao) * Math.sin(Sigma), Math.cos(Sigma))) * 180) / Math.PI;

    if (i === 2000) {
      GoalDistance = (Sigma - DeltaSigma01) * r;
    }
    EstDistanceList.push(((Sigma - DeltaSigma01) * r) / 1000);
    bucketCoordinateSample_(buckets, Lambda, Phi);
  }

  return [flattenBuckets_(buckets.lat), flattenBuckets_(buckets.lon), (Alpha1 * 180) / Math.PI, ArcLength, EstDistanceList, GoalDistance];
}
