import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Mars } from '@app/engine/rendering/draw-manager/celestial-bodies/mars';
import { Earth } from '@app/engine/rendering/draw-manager/earth';
import { vi } from 'vitest';

const START_MS = Date.UTC(2026, 11, 25);
const SEGMENTS = 8192;

type Point = { x: number; y: number; z: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('the drawn orbit paths follow the ephemeris', () => {
  beforeEach(() => {
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: new Date(START_MS) } as never);
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue({ createOrbitPath: () => ({ isGarbage: false }), add: vi.fn() } as never);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => null } as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ getBodyById: () => null } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  // Seen from Mercury, a year of Earth's path has four loops.
  it.each([SolarBody.Mercury, SolarBody.Venus, SolarBody.Mars, SolarBody.Sun])('Earth stays within a tenth of its radius, centered on %s', (centerBody) => {
    const earth = new Earth();
    const stepMs = (earth.orbitalPeriod * 1000) / SEGMENTS;
    let worst = 0;

    settingsManager.centerBody = centerBody;
    earth.drawFullOrbitPath();

    expect(earth.svCache).toHaveLength(SEGMENTS);
    for (let i = 0; i < SEGMENTS; i += 37) {
      worst = Math.max(worst, distance(earth.svCache[i], earth.getTeme(new Date(START_MS + i * stepMs), centerBody).position));
    }
    expect(worst).toBeLessThan(637);
  });

  it('does not start from the position cached up to ten minutes earlier', () => {
    const mars = new Mars();

    settingsManager.centerBody = SolarBody.Sun;
    mars.getTeme(new Date(START_MS - 590_000), SolarBody.Sun);
    mars.drawFullOrbitPath();

    const exact = new Mars().getTeme(new Date(START_MS), SolarBody.Sun)!.position;

    expect(mars.svCache).toHaveLength(SEGMENTS);
    expect(distance(mars.svCache[0], exact)).toBeLessThan(1);
  });
});
