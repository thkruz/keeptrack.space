import { ECLIPSE_GLSL } from '@app/engine/rendering/draw-manager/eclipse-glsl';
import { describe, expect, it, vi } from 'vitest';
import { type EclipseBodies, eclipseMissKm, MOON_RADIUS_KM, SUN_RADIUS_KM, sunlightLeft, sunlightLeftAt } from '../eclipse-math';
import { eclipseSunlight } from '../eclipse-nodes';

/** The few parts of three/tsl that the function uses, with plain numbers, so that its formula runs without a GPU */
vi.mock('three/tsl', () => {
  type Value = number | Numbers;
  class Numbers {
    constructor(public v: number[]) {}
    private with_(other: Value, f: (a: number, b: number) => number): Numbers {
      const b = other instanceof Numbers ? other.v : [other];

      return new Numbers(Array.from({ length: Math.max(this.v.length, b.length) }, (_, i) => f(this.v[i] ?? this.v[0], b[i] ?? b[0])));
    }
    add = (o: Value) => this.with_(o, (a, b) => a + b);
    sub = (o: Value) => this.with_(o, (a, b) => a - b);
    mul = (o: Value) => this.with_(o, (a, b) => a * b);
    div = (o: Value) => this.with_(o, (a, b) => a / b);
    greaterThan = (o: Value) => this.with_(o, (a, b) => Number(a > b));
    lessThan = (o: Value) => this.with_(o, (a, b) => Number(a < b));
    oneMinus = () => new Numbers(this.v.map((a) => 1 - a));
    toVar = () => new Numbers([...this.v]);
    assign = (o: Numbers) => {
      this.v = [...o.v];
    };
    get xyz() {
      return new Numbers(this.v.slice(0, 3));
    }
    get w() {
      return new Numbers([this.v[3]]);
    }
  }
  const of = (x: Value) => (x instanceof Numbers ? x : new Numbers([x]));
  const length = (x: Numbers) => new Numbers([Math.hypot(...x.v)]);

  return {
    numbers: (...v: number[]) => new Numbers(v),
    float: of,
    length,
    abs: (x: Numbers) => new Numbers(x.v.map(Math.abs)),
    acos: (x: Numbers) => new Numbers(x.v.map(Math.acos)),
    sqrt: (x: Numbers) => new Numbers(x.v.map(Math.sqrt)),
    normalize: (x: Numbers) => x.div(length(x)),
    max: (a: Value, b: number) => new Numbers([Math.max(of(a).v[0], b)]),
    clamp: (a: Value, low: number, high: number) => new Numbers([Math.min(Math.max(of(a).v[0], low), high)]),
    If: (test: Numbers, then: () => void) => {
      if (test.v[0]) {
        then();
      }
    },
  };
});

const AU_KM = 149_597_870.7;
const EARTH_KM = 6378.137;
/** The Moon on the line between the Sun and the middle of the Earth. Its nearest ground sees a total eclipse. */
const bodies = (moonKm: number): EclipseBodies => ({ sun: [AU_KM, 0, 0], moon: [moonKm, 0, 0], sunRadiusKm: SUN_RADIUS_KM, moonRadiusKm: MOON_RADIUS_KM });

/** Adds up a Sun with the same dimming toward its edge, point by point. */
const summedLight = (ratio: number, apart: number): number => {
  const steps = 800;
  let all = 0;
  let left = 0;

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const x = ((i + 0.5) / steps) * 2 - 1;
      const y = ((j + 0.5) / steps) * 2 - 1;
      const r2 = x * x + y * y;

      if (r2 < 1) {
        const light = 1 - 0.6 * (1 - Math.sqrt(1 - r2));

        all += light;
        left += (x - apart) ** 2 + y * y < ratio * ratio ? 0 : light;
      }
    }
  }

  return left / all;
};

describe('The light that is left in an eclipse', () => {
  it('is all outside the half-shadow and none in the full shadow', () => {
    expect(sunlightLeftAt(1.05, 2.05)).toBe(1);
    expect(sunlightLeftAt(1.05, 0.04)).toBe(0);
    expect(sunlightLeftAt(1.05, 2.04)).toBeLessThan(1);
    expect(sunlightLeftAt(1.05, 0.06)).toBeGreaterThan(0);
  });

  it('never grows while the Moon moves in, and has no jumps', () => {
    for (const ratio of [0.92, 0.98, 1, 1.02, 1.08]) {
      let before = 0;

      for (let apart = 0; apart < 2.2; apart += 0.001) {
        const left = sunlightLeftAt(ratio, apart);

        expect(left).toBeGreaterThanOrEqual(before - 1e-7);
        if (apart > 0) {
          expect(left - before).toBeLessThan(0.003);
        }
        before = left;
      }
    }
  });

  it('is within 0.045 of a Sun that is added up point by point', () => {
    for (const ratio of [0.92, 0.95, 1.03, 1.08]) {
      for (const apart of [0, 0.05, 0.2, 0.5, 0.8, 1.1, 1.5, 1.8]) {
        expect(Math.abs(sunlightLeftAt(ratio, apart) - summedLight(ratio, apart)), `${ratio} ${apart}`).toBeLessThan(0.045);
      }
    }
  });

  it('depends on the distance of the Moon: total when it is near, a ring when it is far', () => {
    expect(sunlightLeft([EARTH_KM, 0, 0], bodies(363_000))).toBe(0);
    const ring = sunlightLeft([EARTH_KM, 0, 0], bodies(405_000));

    expect(ring).toBeGreaterThan(0.05);
    expect(ring).toBeLessThan(0.15);
    // 5,000 km to the side, almost out of the half-shadow
    expect(sunlightLeft([4000, 3400, 0], bodies(363_000))).toBeGreaterThan(0.9);
    expect(sunlightLeft([4000, 4000, 0], bodies(363_000))).toBe(1);
  });

  it('is the same whatever the origin of the frame is', () => {
    const shift = [1000, -2000, 3000];
    const move = (v: ArrayLike<number>) => shift.map((s, i) => s + v[i]);
    const here = bodies(384_400);

    expect(sunlightLeft(move([6300, 900, 0]), { ...here, sun: move(here.sun), moon: move(here.moon) })).toBeCloseTo(sunlightLeft([6300, 900, 0], here), 9);
  });
});

describe('The distance of the shadow from the Earth', () => {
  const miss = (moon: number[]) => eclipseMissKm({ ...bodies(0), moon }, [0, 0, 0], EARTH_KM);

  it('changes sign where the half-shadow touches the ground', () => {
    // Half-shadow 3,570 km plus the Earth 6,378 km
    expect(miss([384_400, 9000, 0])).toBeLessThan(0);
    expect(miss([384_400, 11_000, 0])).toBeGreaterThan(0);
    expect(miss([384_400, 40_000, 0])).toBeCloseTo(30_000, -3);
  });

  it('is never reached while the Moon is on the night side', () => {
    expect(miss([-384_400, 0, 0])).toBe(Infinity);
  });

  it('is above 0 only where the function gives all the light', () => {
    for (let y = 0; y < 12_000; y += 250) {
      const here = { ...bodies(0), moon: [384_400, y, 0] };
      let least = 1;

      for (let angle = 0; angle <= 1.6; angle += 0.01) {
        least = Math.min(least, sunlightLeft([EARTH_KM * Math.cos(angle), EARTH_KM * Math.sin(angle), 0], here));
      }
      if (eclipseMissKm(here, [0, 0, 0], EARTH_KM) > 0) {
        expect(least, `Moon at ${y} km`).toBe(1);
      }
    }
  });
});

type Shade = (point: number[], sun: number[], moon: number[]) => number;

/** The GLSL as JavaScript. A part that this does not translate gives NaN or an error. */
const glslShade = (): Shade => {
  const code = ECLIPSE_GLSL.replace(/float (\w+)\(([^)]*)\) \{/gu, (_all, name, inputs) => `const ${name} = (${inputs.replace(/\b(?:float|vec3|vec4) /gu, '')}) => {`)
    .replace(/^(\s*)(?:float|vec3) (\w+) =/gmu, '$1let $2 =')
    .replace(/(sun|moon)\.xyz - point/gu, 'minus($1, point)')
    .replace('normalize(toSun) - normalize(toMoon)', 'minus(normalize(toSun), normalize(toMoon))')
    .replace(/\.w\b/gu, '[3]');
  const length = (v: number[]) => Math.hypot(...v);

  return new Function('minus', 'length', 'normalize', 'clamp', `const { max, abs, acos, sqrt } = Math;\n${code}\nreturn eclipseSunlight;`)(
    (a: number[], b: number[]) => b.slice(0, 3).map((x, i) => a[i] - x),
    length,
    (v: number[]) => v.map((x) => x / length(v)),
    (x: number, low: number, high: number) => Math.min(Math.max(x, low), high)
  );
};

const tslShade: Shade = (point, sun, moon) => {
  const [p, s, m] = [point, sun, moon].map((v) => numbers(...v));

  return (eclipseSunlight({ point: p, sun: s, moon: m }) as unknown as { v: number[] }).v[0];
};
const { numbers } = (await import('three/tsl')) as unknown as { numbers: (...v: number[]) => never };

describe.each([
  ['GLSL', glslShade()],
  ['TSL', tslShade],
])('The shader in %s', (_name, shade) => {
  it.each([357_000, 384_400, 406_000])('gives the same light as the reference, with the Moon at %d km', (moonKm) => {
    const here = bodies(moonKm);
    const seen = new Set<string>();

    for (let y = 0; y < 5000; y += 20) {
      const point = [Math.sqrt(EARTH_KM ** 2 - y * y), y, 0];
      const left = sunlightLeft(point, here);

      expect(shade(point, [...Array.from(here.sun), SUN_RADIUS_KM], [...Array.from(here.moon), MOON_RADIUS_KM])).toBeCloseTo(left, 5);
      seen.add({ 0: 'full', 1: 'none' }[left] ?? 'part');
    }
    expect(seen.has('part') && seen.has('none')).toBe(true);
    expect(seen.has('full')).toBe(moonKm < 380_000);
  });

  it('gives all the light when the Moon has no size', () => {
    expect(shade([EARTH_KM, 0, 0], [AU_KM, 0, 0, SUN_RADIUS_KM], [363_000, 0, 0, 0])).toBe(1);
  });
});
