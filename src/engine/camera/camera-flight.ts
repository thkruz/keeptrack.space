import { mat3, quat, vec3 } from 'gl-matrix';
import type { FlightObstacle } from './camera-transition';

/**
 * The path of a camera that flies from one body to another across a distance far larger than either view of them.
 *
 * At an even pace such a trip shows nothing: 160 million km in a second leaves Earth behind in one frame and reaches
 * Mars in the last one. Here the speed follows the distance to the nearer body, so the first body shrinks steadily, the
 * second one grows steadily, and the empty part between them is crossed quickly.
 *
 * All numbers are plain (double) arrays, and the eye is given relative to the nearer body. A 32-bit position measured
 * from the far body would be off by hundreds of kilometers at Neptune, which shows as shaking.
 */

type Vec3Like = ArrayLike<number>;

/** A camera pose relative to the body it looks at or leaves: `eye` in km, axes as the rows of a view matrix. */
export interface FlightPose {
  eye: Vec3Like;
  right: Vec3Like;
  forward: Vec3Like;
  up: Vec3Like;
}

export interface FlightFrame {
  /** Eye position in km, relative to the body left (`isNearStart`) or to the destination. */
  eye: vec3;
  right: vec3;
  forward: vec3;
  up: vec3;
  isNearStart: boolean;
}

/** The trip is a flight when it is at least this many times longer than the two viewing distances together. */
const MIN_TRIP_RATIO = 5;
/** Part of the time spent speeding up, and again slowing down. */
const RAMP = 0.3;
/** Part of the time in which the camera turns from the old view to its destination. */
const TURN_END = 0.4;
/** A sweep that stays below the first angle from the equator is kept level; above the second one it is not. */
const LEVEL_TO = (60 * Math.PI) / 180;
const NO_LEVEL_FROM = (80 * Math.PI) / 180;
/** How much farther out than its start the camera rounds a body that is in the way. */
const DETOUR_LIFT = 0.2;
/** How far from its center the path rounds a third body, and how long before and after it the path bends, in radii. */
const OBSTACLE_CLEARANCE = 1.5;
const OBSTACLE_BEND = 4;

const smooth = (x: number): number => {
  const t = Math.min(Math.max(x, 0), 1);

  return t * t * (3 - 2 * t);
};

/** Constant speed with soft ends: 0 to 1, with zero speed and acceleration at both ends. */
const easeEnds = (t: number): number => {
  const ramp = (x: number) => RAMP * (x * x * x - (x * x * x * x) / 2);
  const total = 1 - RAMP;

  if (t < RAMP) {
    return ramp(t / RAMP) / total;
  }
  if (t > 1 - RAMP) {
    return 1 - ramp((1 - t) / RAMP) / total;
  }

  return (t - RAMP / 2) / total;
};

const vec = (x = 0, y = 0, z = 0): vec3 => [x, y, z] as vec3;
const identity = (): quat => [0, 0, 0, 1] as quat;
const copy = (v: Vec3Like): vec3 => vec(v[0], v[1], v[2]);

/** A unit vector at a right angle to `axis`, along `hint` as far as possible. */
const perpendicular = (axis: vec3, hint: vec3): vec3 => {
  for (const candidate of [hint, vec(0, 0, 1), vec(1, 0, 0)]) {
    const out = vec3.scaleAndAdd(vec(), candidate, axis, -vec3.dot(candidate, axis));

    if (vec3.length(out) > 1e-6 * Math.max(vec3.length(candidate), 1e-12)) {
      return vec3.normalize(out, out);
    }
  }

  return vec(0, 1, 0);
};

/** The shortest rotation from one unit vector to another; about `spare` when they are opposite. */
const rotationBetween = (from: vec3, to: vec3, spare: vec3): quat => {
  const axis = vec3.cross(vec(), from, to);
  const angle = Math.atan2(vec3.length(axis), vec3.dot(from, to));

  if (vec3.length(axis) < 1e-9) {
    vec3.copy(axis, perpendicular(from, spare));
  }

  return quat.setAxisAngle(identity(), vec3.normalize(axis, axis), angle);
};

const orientation = (pose: FlightPose): quat => {
  const m = [...copy(pose.right), ...copy(pose.forward), ...copy(pose.up)] as unknown as mat3;
  const out = identity();

  quat.fromMat3(out, m);

  return quat.normalize(out, out);
};

const yawOf = (forward: Vec3Like): number => Math.atan2(forward[1], forward[0]);
const pitchOf = (forward: Vec3Like): number => Math.atan2(forward[2], Math.hypot(forward[0], forward[1]));

/** The view in a direction, rolled around it by `roll`. Without a roll north is up. */
const viewAt = (yaw: number, pitch: number, roll = 0): FlightPose => {
  const level = vec(Math.sin(yaw), -Math.cos(yaw), 0);
  const lift = vec(-Math.sin(pitch) * Math.cos(yaw), -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch));
  const [c, s] = [Math.cos(roll), Math.sin(roll)];

  return {
    eye: vec(),
    forward: vec(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)),
    right: vec3.scaleAndAdd(vec(), vec3.scale(vec(), level, c), lift, s),
    up: vec3.scaleAndAdd(vec(), vec3.scale(vec(), lift, c), level, -s),
  };
};

/** How far a view is rolled: 0 when north is up. */
const rollOf = ({ forward, right }: FlightPose): number => {
  const level = viewAt(yawOf(forward), pitchOf(forward));

  return Math.atan2(vec3.dot(copy(right), copy(level.up)), vec3.dot(copy(right), copy(level.right)));
};

/**
 * Turns a view to a direction as a head does: sideways the short way, and up or down. North stays up on the way, and a
 * view that was rolled becomes level. The shortest rotation would roll the picture, up to upside down.
 */
const levelTurn = (from: FlightPose, direction: vec3, part: number): FlightPose => {
  const yaw = yawOf(from.forward);
  const pitch = pitchOf(from.forward);
  const sideways = yawOf(direction) - yaw;

  return viewAt(yaw + Math.atan2(Math.sin(sideways), Math.cos(sideways)) * part, pitch + (pitchOf(direction) - pitch) * part, rollOf(from) * (1 - part));
};

/**
 * How well a sweep of the view from one direction to another can stay level: 1, or 0 when it goes near the pole, where a
 * level view would have to spin around in a moment.
 */
const levelPart = (first: vec3, last: vec3): number => {
  const axis = vec3.cross(vec(), first, last);
  let height = Math.max(Math.abs(first[2]), Math.abs(last[2]));

  if (vec3.length(axis) > 1e-9) {
    vec3.normalize(axis, axis);
    const top = vec3.scaleAndAdd(vec(), vec(0, 0, 1), axis, -axis[2]);
    const isOnTheWay = (sign: number) => sign * vec3.dot(vec3.cross(vec(), first, top), axis) > 0 && sign * vec3.dot(vec3.cross(vec(), top, last), axis) > 0;

    if (isOnTheWay(1) || isOnTheWay(-1)) {
      height = vec3.length(top);
    }
  }

  return 1 - smooth((Math.asin(Math.min(height, 1)) - LEVEL_TO) / (NO_LEVEL_FROM - LEVEL_TO));
};

/**
 * Sideways distance from the line of travel, for a view that is `ownAlong` past its body (negative: the body is still
 * ahead). A body in the way is rounded at the distance the camera already has from
 * it; otherwise the path keeps its own offset.
 */
const sideways = (along: number, ownAlong: number, radius: number, own: number): number => {
  if (ownAlong >= 0) {
    return own;
  }
  const passed = 1 - Math.min(Math.max(along / ownAlong, 0), 1);
  const lifted = radius * (1 + DETOUR_LIFT * smooth(passed));

  return Math.max(own, along >= 0 ? lifted : Math.sqrt(Math.max(lifted * lifted - along * along, 0)));
};

/** The sideways step that takes the path (`first` to `last` along the line of travel) around a third body that is on it. */
const aroundObstacle = (position: vec3, radius: number, direction: vec3, [first, last]: readonly [number, number], along: number, spare: vec3): vec3 => {
  const at = vec3.dot(position, direction);
  const away = vec3.scaleAndAdd(vec(), vec3.negate(vec(), position), direction, at);
  const distance = vec3.length(away);
  const missing = OBSTACLE_CLEARANCE * radius - distance;

  if (at <= first || at >= last || missing <= 0) {
    return vec();
  }
  vec3.copy(away, distance > 1e-6 * radius ? vec3.scale(away, away, 1 / distance) : spare);

  // Both ends of the trip stay where they are, also for a moon that is nearer to its planet than the usual bend.
  const bend = Math.min(OBSTACLE_BEND * radius, at - first, last - at);

  return vec3.scale(away, away, missing * smooth(1 - Math.abs(along - at) / bend));
};

/**
 * How many times over the view changes scale during the trip (natural logarithm), or null when the bodies are so close
 * to each other that the trip is an ordinary camera move.
 */
export const flightScale = (fromDistance: number, toDistance: number, separation: number): number | null => {
  if (!(fromDistance > 0) || !(toDistance > 0) || !(separation >= MIN_TRIP_RATIO * (fromDistance + toDistance))) {
    return null;
  }

  return Math.asinh(separation / (2 * fromDistance)) + Math.asinh(separation / (2 * toDistance));
};

/**
 * The camera at `t` (0 to 1) of the flight.
 * @param from the view left, relative to the first body
 * @param to the view at the end, relative to the destination
 * @param separation from the first body to the destination, km
 * @param obstacles other bodies to go around
 */
export const flightFrame = (t: number, from: FlightPose, to: FlightPose, separation: Vec3Like, obstacles: readonly FlightObstacle[] = []): FlightFrame => {
  const start = copy(from.eye);
  const end = copy(to.eye);
  const between = copy(separation);
  const direction = vec3.normalize(vec(), between);
  const startRadius = vec3.length(start);
  const endRadius = vec3.length(end);
  const startAlong = vec3.dot(start, direction);
  const endAlong = vec3.dot(end, direction);
  const half = (vec3.length(between) + endAlong - startAlong) / 2;

  // Speed follows the distance to the nearer body. Each half gets the time its change of scale needs, so the speeds meet.
  const startScale = Math.asinh(half / startRadius);
  const endScale = Math.asinh(half / endRadius);
  const middle = startScale / (startScale + endScale);
  const u = easeEnds(t);
  const isNearStart = u < middle;
  const travelled = isNearStart ? (half * Math.sinh((startScale * u) / middle)) / Math.sinh(startScale) : 0;
  const remaining = isNearStart ? 0 : (half * Math.sinh((endScale * (1 - u)) / (1 - middle))) / Math.sinh(endScale);
  const alongStart = startAlong + (isNearStart ? travelled : 2 * half - remaining);
  const alongEnd = endAlong - (isNearStart ? 2 * half - travelled : remaining);

  // Sideways: the offset of the first view fades into the offset of the last one in the empty part of the trip.
  const startOwn = vec3.length(vec3.scaleAndAdd(vec(), start, direction, -startAlong));
  const endOwn = vec3.length(vec3.scaleAndAdd(vec(), end, direction, -endAlong));
  // The fade stays inside the trip: the middle is close to one end when one view is much wider than the other.
  const fadeStart = Math.max(middle - 0.2, 0);
  const change = smooth((u - fadeStart) / (Math.min(middle + 0.2, 1) - fadeStart));
  const startSide = perpendicular(direction, start);
  const endSide = perpendicular(direction, end);
  const side = vec3.scale(vec(), startSide, sideways(alongStart, startAlong, startRadius, startOwn) * (1 - change));

  vec3.scaleAndAdd(side, side, endSide, sideways(-alongEnd, -endAlong, endRadius, endOwn) * change);

  for (const { position, radius } of obstacles) {
    const away = aroundObstacle(
      copy(position),
      radius + Math.max(startRadius, endRadius) / OBSTACLE_CLEARANCE,
      direction,
      [startAlong, vec3.length(between) + endAlong],
      alongStart,
      startSide
    );

    vec3.add(side, side, away);
  }

  const eye = vec3.scaleAndAdd(vec(), side, direction, isNearStart ? alongStart : alongEnd);

  // Look at the destination, then settle on the direction of the last view (the same one unless that view is off center).
  const toDestination = vec3.scaleAndAdd(vec(), side, direction, alongEnd);
  const toForward = copy(to.forward);
  const aim = vec3.normalize(vec(), vec3.negate(toDestination, toDestination));
  const settle = quat.slerp(identity(), identity(), rotationBetween(vec3.normalize(vec(), vec3.negate(vec(), end)), toForward, copy(to.up)), smooth((t - 0.85) / 0.15));

  vec3.transformQuat(aim, aim, settle);

  // The camera first turns to the line of travel, which stays put, then by the small angle from there to the aim. In one
  // step, a view that faces the other way would switch sides as the aim moves a little.
  const lastTurn = vec3.cross(vec(), direction, endSide);
  const toTurned = quat.multiply(identity(), rotationBetween(toForward, direction, lastTurn), orientation(to));
  const turn = smooth(t / TURN_END);
  const rotation = orientation(levelTurn(from, direction, turn));

  // Both of these face along the line of travel, so this step only rolls the picture level.
  const finish = smooth((t - TURN_END) / (1 - TURN_END));

  quat.slerp(rotation, rotation, toTurned, finish);
  quat.multiply(rotation, quat.slerp(identity(), identity(), rotationBetween(direction, aim, lastTurn), turn), rotation);

  // Turning to the aim rolls the picture a little. Take that out, so that north stays up.
  const forward = vec3.transformQuat(vec(), vec(0, 1, 0), rotation);
  const extraRoll = rollOf({ eye, forward, right: vec3.transformQuat(vec(), vec(1, 0, 0), rotation), up: forward }) - rollOf(from) * (1 - turn) - rollOf(to) * finish;
  // When only a part of it is taken out, half a turn to the left and half a turn to the right must still give the same
  // picture, or it would flip on the way. A small part is zero there; a large one is the whole half turn.
  const part = levelPart(direction, toForward);
  const wayRound = part < 0.5 ? part * Math.sin(extraRoll) : 2 * Math.atan2(part * Math.sin(extraRoll / 2), Math.cos(extraRoll / 2));

  quat.multiply(rotation, quat.setAxisAngle(identity(), forward, wayRound), rotation);

  return {
    eye,
    right: vec3.transformQuat(vec(), vec(1, 0, 0), rotation),
    forward,
    up: vec3.transformQuat(vec(), vec(0, 0, 1), rotation),
    isNearStart,
  };
};
