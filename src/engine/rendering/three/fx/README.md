# three.js effects

Effects for any project that draws with the `WebGPURenderer` of three.js, on WebGPU and on its WebGL2 fallback.
A project copies this folder and points `@keeptrack/plugin-api/three-fx` at its `index.ts`.

## Two kinds

| Kind | What it is | Use it for |
|---|---|---|
| Effect | A class that implements `ThreeEffect<Input>` and draws pictures of its own | Bloom, clouds, lookup tables |
| Shading function | A pure function that takes shader nodes in one object and returns nodes | Water, air, rock, flames: anything that is the material of a shape |

An effect can offer both: tables from a class, and a function that reads them.

## Rules

1. **Imports:** only `three/webgpu`, `three/tsl`, `three/addons/*`, this base and other effects. `fx-imports.test.ts` fails otherwise.
2. **Input:** everything from the app comes in through one typed input: camera, Sun, time, pictures, sizes. No settings, no globals.
3. **Vectors:** right-handed. A direction is a unit vector and is named for where it points (`toSun`, `toCamera`, `up`). All vectors of one
   input are in one space, and its comment says which. In the frame of a planet, z points to the north pole.
4. **Units:** the name or the comment of a field gives its unit (`heightKm`, `sizeM`). Angles are radians. `timeS` is seconds from any start.
5. **Depth:** through `SceneDepth`. Never write `depth` with a formula of your own.
6. **Color:** say whether a color is light (linear) or display color, in the name or in the comment.
7. **Pictures:** `uv` (0, 0) is the top left corner. Read them with `Picture`, which hides the difference between the graphics APIs.
8. **Quality:** accept a `QualityLevel`, or numbers that `pickByQuality` chose. "Automatic" is for the app: it picks one of the levels.
9. **State:** none outside the object, so that two can run on one page. `dispose()` frees every target, material, shape and picture that
   the effect made, and nothing that it was given.
10. **Warm-up:** `prepare()` builds every shader without holding up a frame.

## Example pages

Each effect has a page without any code of the app. The runner builds it, draws it without a window on both graphics APIs, saves the
pictures and stops with an error on a blank picture, a page error or the wrong graphics API:

```bash
node docs/examples/three-fx/run.mjs docs/examples/three-fx/bloom.ts --out <folder>
```

Add `--serve <port>` to look at it in a browser. A page takes `?gl=1` (WebGL2), `?quality=low` and `?t=12` (stop at 12 s).
