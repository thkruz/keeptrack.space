import { FlightFrame, FlightPose, flightFrame, flightScale } from '@app/engine/camera/camera-flight';

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: number[]) => v.map((x) => x / Math.hypot(...v));
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A view from `eye` straight at its body. */
const lookingAtBody = (eye: number[]): FlightPose => {
  const forward = unit(eye.map((x) => -x));
  const right = unit(cross(forward, Math.abs(forward[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1]));

  return { eye, forward, right, up: cross(right, forward) };
};

const MARS = [1.6e8, 2e7, 5e6];
const NEPTUNE = [-4.4e9, 5e8, -2e8];
const separationOf = (v: number[]) => Math.hypot(...v);
const distances = (frame: FlightFrame, separation: number[]) => {
  const eye = Array.from(frame.eye);
  const sign = frame.isNearStart ? -1 : 1;
  const other = Math.hypot(...eye.map((x, i) => x + sign * separation[i]));
  const own = Math.hypot(...eye);

  return frame.isNearStart ? { start: own, end: other } : { start: other, end: own };
};

describe('camera flight between bodies', () => {
  const steps = Array.from({ length: 301 }, (_, i) => i / 300);

  describe.each([
    ['Mars', MARS],
    ['Neptune', NEPTUNE],
  ])('to %s', (_name, separation) => {
    // Eyes on every side of the body, so that the body left or the destination is in the way in some of them.
    const eyes = [unit(separation), unit(separation.map((x) => -x)), [0, 0, 1], [0.6, -0.8, 0], unit([-1, 2, 0.4])];

    it.each(eyes.map((eye) => [eye]))('starts and ends exactly on the two views (from %j)', (eye) => {
      const from = lookingAtBody(eye.map((x) => x * 45000));
      const to = lookingAtBody(eye.map((x) => x * 20000));

      for (const [t, pose] of [
        [0, from],
        [1, to],
      ] as const) {
        const frame = flightFrame(t, from, to, separation);

        expect(frame.isNearStart).toBe(t === 0);
        for (const key of ['eye', 'right', 'forward', 'up'] as const) {
          const size = key === 'eye' ? 45000 : 1;

          for (let i = 0; i < 3; i++) {
            expect(frame[key][i] / size).toBeCloseTo(pose[key][i] / size, 5);
          }
        }
      }
    });

    it.each(eyes.map((eye) => [eye]))('never enters either body (from %j)', (eye) => {
      const from = lookingAtBody(eye.map((x) => x * 45000));
      const to = lookingAtBody(eye.map((x) => x * 20000));

      for (const t of steps) {
        const { start, end } = distances(flightFrame(t, from, to, separation), separation);

        expect(start).toBeGreaterThan(45000 * 0.98);
        expect(end).toBeGreaterThan(20000 * 0.98);
      }
    });

    it.each(eyes.map((eye) => [eye]))('changes the size of the nearer body by small steps (from %j)', (eye) => {
      const from = lookingAtBody(eye.map((x) => x * 45000));
      const to = lookingAtBody(eye.map((x) => x * 20000));
      let last = distances(flightFrame(0, from, to, separation), separation);
      let lastForward = flightFrame(0, from, to, separation).forward;

      for (const t of steps.slice(1)) {
        const frame = flightFrame(t, from, to, separation);
        const now = distances(frame, separation);
        const ratio = Math.min(now.start, now.end) / Math.min(last.start, last.end);

        expect(Math.abs(Math.log(ratio))).toBeLessThan(0.15);
        // No sudden swing either: under 5 degrees a step.
        expect(dot(frame.forward, lastForward)).toBeGreaterThan(Math.cos((5 * Math.PI) / 180));
        last = now;
        lastForward = frame.forward;
      }
    });
  });

  describe('north stays up', () => {
    /** A view from `km` away that looks at its body along a heading and an angle above or below the equator, in degrees. */
    const view = (yaw: number, pitch: number, km: number) => {
      const [y, p] = [yaw, pitch].map((x) => (x * Math.PI) / 180);

      return lookingAtBody([Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)].map((x) => -x * km));
    };
    const tilt = ({ forward, right }: FlightFrame) => {
      const level = unit(cross(Array.from(forward), [0, 0, 1]));

      return (Math.acos(Math.min(1, dot(right, level))) * 180) / Math.PI;
    };
    const headings = [0, 50, 100, 150, 200, 250, 300, 350];

    // The finish of a flight that ends almost opposite to its line of travel (7 degrees) goes over a pole. That one may roll.
    it.each(headings.filter((to) => Math.abs(((to - 7 + 540) % 360) - 180) < 130))('also when the camera has to turn around (to a view at %i degrees)', (to) => {
      for (const from of headings) {
        for (const t of steps) {
          expect(tilt(flightFrame(t, view(from, -25, 45000), view(to, -10, 20000), MARS))).toBeLessThan(0.1);
        }
      }
    });

    it('and a view that the user has rolled does not flip on the way', () => {
      const rad = (deg: number) => (deg * Math.PI) / 180;
      const rolled = (yaw: number, pitch: number, roll: number, distance: number): FlightPose => {
        const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
        const level = unit(cross(forward, [0, 0, 1]));
        const lift = cross(level, forward);
        const right = level.map((x, i) => x * Math.cos(roll) + lift[i] * Math.sin(roll));

        return { eye: forward.map((x) => -x * distance), forward, right, up: cross(right, forward) };
      };
      const from = rolled(rad(30), rad(-25), rad(90), 45_000);
      const to = rolled(rad(150), rad(-60), rad(90), 20_000);
      let last: number[] | null = null;

      for (let t = 0; t <= 1; t += 0.002) {
        const right = Array.from(flightFrame(t, from, to, [1.6e8, 2e7, 5e6]).right);

        // 4 degrees
        expect(last ? dot(last, right) : 1).toBeGreaterThan(Math.cos(rad(4)));
        last = right;
      }
    });

    it('and a flight over a pole rolls instead of spinning around in one frame', () => {
      const [from, to] = [view(30, -25, 45000), view(187.1, -25, 20000)];
      let last = flightFrame(0, from, to, MARS);

      for (const t of steps.slice(1)) {
        const frame = flightFrame(t, from, to, MARS);

        expect(dot(frame.right, last.right)).toBeGreaterThan(Math.cos((9 * Math.PI) / 180));
        last = frame;
      }
    });
  });

  it('looks at the destination for the second half of the trip', () => {
    const from = lookingAtBody([45000, 0, 0]);
    const to = lookingAtBody([20000, 0, 0]);

    for (const t of steps.filter((x) => x > 0.65)) {
      const frame = flightFrame(t, from, to, MARS);

      expect(frame.isNearStart).toBe(false);
      expect(dot(frame.forward, unit(Array.from(frame.eye).map((x) => -x)))).toBeCloseTo(1, 5);
    }
  });

  it.each([
    ['the Sun to a spacecraft', 3e8, 0.05],
    ['a spacecraft to the Sun', 0.05, 3e8],
  ])('starts and ends exactly on views of very different size (%s)', (_name, fromKm, toKm) => {
    const separation = [2e10, 0, 0];
    const from = lookingAtBody([0, fromKm, 0]);
    const to = lookingAtBody([0, 0, toKm]);
    const missed = (t: number, pose: FlightPose) => Math.hypot(...Array.from(flightFrame(t, from, to, separation).eye).map((x, i) => x - pose.eye[i]));

    expect(missed(0, from) / fromKm).toBeLessThan(1e-4);
    expect(missed(1, to) / toKm).toBeLessThan(1e-4);
  });

  // Moons on opposite sides of their planet: Metis is only 1.8 radii from the center of Jupiter.
  it.each([
    ['exactly between them', 0, 1.8],
    ['a little off the line', 0.5, 1.8],
    ['far from both', 0.2, 20],
  ])('goes around a planet that is %s', (_name, offLine, moonRadii) => {
    const radius = 71492;
    const separation = [2 * moonRadii * radius, 0, 0];
    const obstacle = { position: [moonRadii * radius, offLine * radius, 0], radius };

    for (const eye of [
      [0, 0, 1],
      [0, 1, 0],
      [-1, 0, 0],
    ]) {
      const from = lookingAtBody(eye.map((x) => x * 300));
      const to = lookingAtBody(eye.map((x) => x * 200));
      const nearest = (obstacles: (typeof obstacle)[]) =>
        Math.min(
          ...steps.map((t) => {
            const frame = flightFrame(t, from, to, separation, obstacles);
            const base = frame.isNearStart ? 0 : separation[0];

            return Math.hypot(frame.eye[0] + base - obstacle.position[0], frame.eye[1] - obstacle.position[1], frame.eye[2]);
          })
        );

      expect(nearest([])).toBeLessThan(radius);
      expect(nearest([obstacle])).toBeGreaterThan(1.05 * radius);
      expect(Math.hypot(...Array.from(flightFrame(0, from, to, separation, [obstacle]).eye).map((x, i) => x - from.eye[i]))).toBeLessThan(0.1);
      expect(Math.hypot(...Array.from(flightFrame(1, from, to, separation, [obstacle]).eye).map((x, i) => x - to.eye[i]))).toBeLessThan(0.1);
    }
  });

  it('is only for trips much longer than the two views', () => {
    expect(flightScale(45000, 20000, separationOf(MARS))).toBeGreaterThan(10);
    expect(flightScale(45000, 10000, 384400)).not.toBeNull();
    expect(flightScale(300000, 10000, 384400)).toBeNull();
    expect(flightScale(3e8, 40000, 1.5e8)).toBeNull();
    expect(flightScale(0, 40000, 1.5e8)).toBeNull();
  });
});
