# Eclipse

The shadow of a moon on its planet. One function takes a place on the ground and gives the part of the Sun's light that is
left there: 0 in the full shadow, 1 outside, and in between in the half-shadow and in the ring zone of a moon that is too far
away to cover the Sun. The Sun is darker toward its edge.

```ts
const sunLeft = eclipseSunlight({ point, sun, moon }); // inside Fn()
const light = max(dot(normal, toSun), 0).mul(sunLeft);
```

| Input | Unit | Meaning |
|---|---|---|
| `point` | km | Place on the ground |
| `sun` | km | Center of the Sun, and its radius in w (`SUN_RADIUS_KM`) |
| `moon` | km | Center of the moon, and its radius in w (`MOON_RADIUS_KM`). **0 in w turns the shadow off** and costs one test. |

- All three are in one frame. Its origin must be near the planet, because the GPU has only 7 digits.
- Take the light time off both positions (as seen from the planet), and give both in the axes in which the planet turns. An
  error of 0.01 degrees in one of them moves the shadow by 67 km.
- The function does not know the night side. Multiply direct sunlight only, not the lights of cities.
- There is no light from the air around the shadow, so a total eclipse is black.

`eclipse-math.ts` has no imports: `sunlightLeft()` is the same formula in plain TypeScript, and `eclipseMissKm()` says how far the
half-shadow is from a ball, so that the app can set the radius of the moon to 0. The formula for a Sun of even brightness
is exact; the dimming toward the edge is a fit that is off by 0.04 at most.

It owns nothing, so there is nothing to dispose, and it has no quality levels.

Example: `docs/examples/three-fx/eclipse.ts` (`?view=ring` for a moon that is far away). The page also compares the light on the GPU
with `sunlightLeft()`.
