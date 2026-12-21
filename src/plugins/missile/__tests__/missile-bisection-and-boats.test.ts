import { Missile } from '@app/plugins/missile/missile-math';
import { planSubmarineBoats, SUBMARINE_FLEETS } from '@app/plugins/missile/sub-launch';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Missile as any;

const bisectParams = (goal: number) => ({
  FuelArea1: 1,
  FuelArea2: 1,
  FuelMass: 1,
  FuelVolume: 1,
  RocketArea: 1,
  Altitude: 0,
  RocketCasingMass1: 1,
  RocketCasingMass2: 1,
  RocketCasingMass3: 1,
  NozzleAltitude1: 0,
  drdt: 0,
  dthetadt: 0,
  Distance: 0,
  ArcDistance: 0,
  MassIn: 0,
  GoalDistance: goal,
  FuelDensity: 1,
  BurnRate: 1,
  WarheadMass: 1,
});

describe('Missile.calcBisection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refines the angle coefficient onto a rising range curve', () => {
    // Range grows linearly with the angle coefficient: 10 km per 0.001.
    const trajectory = vi.spyOn(M, 'testTrajectory_').mockImplementation((p: { AngleCoefficient: number }) => p.AngleCoefficient * 10000);
    const ac = M.calcBisection(bisectParams(7003));

    expect(ac).toBeCloseTo(0.7003, 3);
    // 500 scan steps, one seed evaluation, then bisection steps.
    expect(trajectory.mock.calls.length).toBeGreaterThan(502);
  });

  it('skips refinement when the scan already lands within 0.01 percent', () => {
    const trajectory = vi.spyOn(M, 'testTrajectory_').mockImplementation((p: { AngleCoefficient: number }) => p.AngleCoefficient * 10000);
    const ac = M.calcBisection(bisectParams(7000));

    expect(ac).toBeCloseTo(0.7, 6);
    expect(trajectory).toHaveBeenCalledTimes(501);
  });

  it('works on a falling range curve as well (steeper-than-optimal arcs)', () => {
    vi.spyOn(M, 'testTrajectory_').mockImplementation((p: { AngleCoefficient: number }) => (1 - p.AngleCoefficient) * 10000);
    const ac = M.calcBisection(bisectParams(3003));

    expect(ac).toBeGreaterThan(0.69);
    expect(ac).toBeLessThan(0.71);
  });

  it('settles at the end of the scan range when the goal is out of reach', () => {
    vi.spyOn(M, 'testTrajectory_').mockImplementation((p: { AngleCoefficient: number }) => p.AngleCoefficient * 10000);
    const ac = M.calcBisection(bisectParams(1_000_000));

    expect(ac).toBeGreaterThan(0.99);
    expect(ac).toBeLessThan(1.002);
  });
});

describe('planSubmarineBoats with an unreachable target (nearestBoat fallback)', () => {
  const entries = (cls: string, n: number, lat: number, lon: number) =>
    Array.from({ length: n }, (_unused, i) => ({ index: i, desc: `${cls} (Missile) -> Target`, targetLat: lat, targetLon: lon }));

  it('sends every missile out of a single short-range boat from that one hull', () => {
    // Sinpo boats reach 2,000 km; Washington is far beyond that.
    const plan = planSubmarineBoats(entries('Sinpo Sub', 3, 38.9, -77), () => 0.5);

    expect(SUBMARINE_FLEETS['Sinpo Sub'].fleetSize).toBe(1);
    expect(plan.size).toBe(3);
    const points = new Set([...plan.values()].map((p) => `${p.launchLat}|${p.launchLon}`));

    expect(points.size).toBe(1);
  });

  it('falls back to the nearest hull for each target when no boat can range it', () => {
    // Type 092 boats reach 10,000 km from the Pacific; the South Atlantic is out of range of all of them.
    const plan = planSubmarineBoats(entries('Type 092 Sub', 9, -34, -10), () => 0.3);

    expect(plan.size).toBe(9);
    // Same target for every missile, so the nearest-hull rule picks the same boat each time.
    const points = new Set([...plan.values()].map((p) => `${p.launchLat}|${p.launchLon}`));

    expect(points.size).toBe(1);
  });
});
