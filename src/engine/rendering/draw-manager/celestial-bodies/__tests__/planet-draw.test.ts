import { settingsManager } from '@app/engine/core/engine-settings';
import { vec3 } from 'gl-matrix';
import { vi } from 'vitest';
import { CelestialBody } from '../celestial-body';
import { Jupiter } from '../jupiter';
import { Mars } from '../mars';
import { Mercury } from '../mercury';
import { Neptune } from '../neptune';
import { Saturn } from '../saturn';
import { Uranus } from '../uranus';
import { Venus } from '../venus';

type Drawable = CelestialBody & { draw: (sun: vec3, tgt?: WebGLFramebuffer | null) => void };

const sun = vec3.fromValues(1, 2, 3);

describe.each([
  ['Jupiter', () => new Jupiter()],
  ['Mars', () => new Mars()],
  ['Mercury', () => new Mercury()],
  ['Neptune', () => new Neptune()],
  ['Saturn', () => new Saturn()],
  ['Uranus', () => new Uranus()],
  ['Venus', () => new Venus()],
] as [string, () => Drawable][])('%s.draw', (_name, make) => {
  let body: Drawable;
  let base: ReturnType<typeof vi.spyOn>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accessory = (b: any) => b.rings_ ?? b.atmosphere_;

  beforeEach(() => {
    body = make();
    base = vi.spyOn(CelestialBody.prototype, 'draw').mockImplementation(() => undefined);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = accessory(body as any);

    if (a) {
      vi.spyOn(a, 'draw').mockImplementation(() => undefined);
    }
    settingsManager.isDisablePlanets = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisablePlanets = false;
  });

  it('draws nothing before the body is loaded', () => {
    body.draw(sun, null);

    expect(base).not.toHaveBeenCalled();
  });

  it('draws nothing while planets are disabled', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body as any).isLoaded_ = true;
    settingsManager.isDisablePlanets = true;
    body.draw(sun, null);

    expect(base).not.toHaveBeenCalled();
  });

  it('delegates to the base draw with the sun position and target buffer when loaded', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body as any).isLoaded_ = true;
    const fb = {} as WebGLFramebuffer;

    body.draw(sun, fb);

    expect(base).toHaveBeenCalledWith(sun, fb);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = accessory(body as any);

    if (a) {
      // See-through parts wait until every solid body is drawn.
      expect(a.draw).not.toHaveBeenCalled();
      body.drawTranslucent(sun, fb);
      expect(a.draw).toHaveBeenCalledWith(sun, fb);
    }
  });
});
