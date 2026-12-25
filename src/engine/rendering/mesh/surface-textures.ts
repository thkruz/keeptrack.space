/**
 * Tileable detail textures for spacecraft surfaces, made in code. Nothing is downloaded and the result is the same on
 * every machine.
 *
 * Each texel: RG = normal slope (0.5 is flat), B = extra roughness, A = shade (0.5 is unchanged).
 * Smaller mip levels turn lost normal detail into roughness, so distant foil goes satin and does not sparkle.
 */
export const SURFACE_TEXTURE_SIZE = 512;

export const SurfaceLayer = { FOIL: 0, BRUSHED: 1, PAINT: 2, WEAVE: 3, CLOUD: 4, STREAK: 5 } as const;
export const SURFACE_LAYER_COUNT = 6;

const mod = (value: number, n: number): number => ((value % n) + n) % n;

/** Repeatable random number in 0..1 for a lattice point. */
const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);

  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;

  return (h >>> 0) / 4294967295;
};

/** Value noise that repeats every `px` by `py` lattice cells. */
const noise = (x: number, y: number, px: number, py: number, seed: number): number => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = mod(ix, px);
  const x1 = mod(ix + 1, px);
  const y0 = mod(iy, py);
  const y1 = mod(iy + 1, py);
  const a = hash(x0, y0, seed);
  const b = hash(x0, y1, seed);

  return a + (hash(x1, y0, seed) - a) * sx + (b + (hash(x1, y1, seed) - b) * sx - a - (hash(x1, y0, seed) - a) * sx) * sy;
};

const fbm = (u: number, v: number, freq: number, octaves: number, seed: number): number => {
  let sum = 0;
  let amp = 0.5;
  let f = freq;

  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(u * f, v * f, f, f, seed + i);
    amp *= 0.5;
    f *= 2;
  }

  return sum / (1 - 0.5 ** octaves);
};

/** Long marks along u. Every row starts at its own place, so the ends do not line up as bricks. */
const scratches = (u: number, v: number, along: number, rows: number, seed: number): number => {
  const y = v * rows;
  const row = Math.floor(y);
  const f = y - row;
  const mark = (k: number): number => {
    const r = mod(k, rows);

    return noise(u * along + hash(r, 0, seed + 9) * along, r + 0.5, along, rows, seed);
  };

  return mark(row) + (mark(row + 1) - mark(row)) * f * f * (3 - 2 * f);
};

const triangle = (t: number): number => Math.abs(2 * (t - Math.floor(t)) - 1);

/** Distance to the nearest of one random point per cell; repeats every `freq` cells. Its creases form uneven polygons. */
const cells = (u: number, v: number, freq: number, seed: number): number => {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let best = 9;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = mod(ix + dx, freq);
      const cy = mod(iy + dy, freq);
      const ox = ix + dx + hash(cx, cy, seed) - x;
      const oy = iy + dy + hash(cx, cy, seed + 1) - y;

      best = Math.min(best, ox * ox + oy * oy);
    }
  }

  return Math.sqrt(best) / freq;
};

/** A few long folds, each present only in patches. */
const FOLDS: readonly [number, number][] = [
  [2, 1],
  [-1, 3],
  [3, -2],
  [-3, 1],
  [1, -4],
  [4, 3],
];
const foilHeight = (u: number, v: number): number => {
  const wu = u + 0.12 * (fbm(u, v, 3, 4, 11) - 0.5);
  const wv = v + 0.12 * (fbm(u, v, 3, 4, 17) - 0.5);
  let h = 0.55 * cells(wu, wv, 5, 70) + 0.4 * cells(wu, wv, 11, 80) + 0.28 * cells(wu, wv, 23, 90);

  FOLDS.forEach(([kx, ky], i) => {
    const strength = Math.max(0, noise(u * 4, v * 4, 4, 4, 40 + i) - 0.5);

    h += (0.5 * strength * triangle(kx * wu + ky * wv + i * 0.37)) / Math.hypot(kx, ky);
  });

  return h;
};

type Sample = [height: number, rough: number, shade: number];
interface LayerRecipe {
  /** Converts height difference per texture width into slope. */
  slope: number;
  sample: (u: number, v: number) => Sample;
}

const LAYERS: readonly LayerRecipe[] = [
  { slope: 0.85, sample: (u, v) => [foilHeight(u, v), 0.05 + 0.12 * fbm(u, v, 6, 3, 3), 0.5 + 0.12 * (fbm(u, v, 5, 3, 5) - 0.5)] },
  {
    // Brush marks run along u.
    slope: 0.02,
    sample: (u, v) => {
      const lines = 0.6 * scratches(u, v, 4, 256, 21) + 0.4 * scratches(u, v, 9, 128, 22);
      const smudge = fbm(u, v, 4, 4, 23);

      return [lines, 0.08 + 0.25 * smudge * lines, 0.5 + 0.14 * (lines - 0.5) + 0.1 * (smudge - 0.5)];
    },
  },
  {
    slope: 0.016,
    sample: (u, v) => {
      const stain = fbm(u, v, 3, 5, 31);

      return [fbm(u, v, 48, 2, 30), 0.08 + 0.2 * stain, 0.5 + 0.2 * (stain - 0.5) + 0.05 * (fbm(u, v, 64, 2, 33) - 0.5)];
    },
  },
  {
    // 2x2 twill, 16 tows across the tile.
    slope: 0.05,
    sample: (u, v) => {
      const x = u * 32;
      const y = v * 32;
      const isWarp = mod(Math.floor(x) + Math.floor(y), 4) < 2;
      const across = (isWarp ? x : y) % 1;
      const bulge = Math.sqrt(Math.max(0, 1 - (2 * across - 1) ** 2));

      return [bulge, isWarp ? 0.12 : 0.2, 0.44 + 0.08 * bulge + (isWarp ? 0.05 : 0)];
    },
  },
  { slope: 0, sample: (u, v) => [0, fbm(u, v, 3, 3, 52), fbm(u + 0.2 * fbm(u, v, 4, 3, 50), v + 0.2 * fbm(u, v, 4, 3, 51), 5, 6, 53)] },
  {
    // Soot, ice run-off and handling marks, long in v.
    slope: 0.01,
    sample: (u, v) => {
      const streak = 0.6 * noise(u * 48, v * 3, 48, 3, 61) + 0.4 * noise(u * 128, v * 6, 128, 6, 62);

      return [fbm(u, v, 32, 2, 60), 0.1 + 0.25 * streak, 0.5 + 0.2 * (streak - 0.5) + 0.2 * (fbm(u, v, 4, 4, 63) - 0.5)];
    },
  },
];

const toByte = (value: number): number => Math.max(0, Math.min(255, Math.round(value * 255)));

/** Mip levels of one layer, largest first, down to 1x1. */
export const buildSurfaceLayer = (index: number, size = SURFACE_TEXTURE_SIZE): Uint8Array[] => {
  const { sample, slope } = LAYERS[index];
  const height = new Float32Array(size * size);
  // Working values: slope x, slope y, roughness squared, shade, mean of slope squared.
  let level = new Float32Array(size * size * 5);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const [h, rough, shade] = sample((x + 0.5) / size, (y + 0.5) / size);

      height[i] = h;
      level[i * 5 + 2] = rough * rough;
      level[i * 5 + 3] = shade;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (height[y * size + ((x + 1) % size)] - height[y * size + ((x + size - 1) % size)]) * size * 0.5 * slope;
      const dy = (height[((y + 1) % size) * size + x] - height[((y + size - 1) % size) * size + x]) * size * 0.5 * slope;

      level[i * 5] = Math.max(-1, Math.min(1, -dx));
      level[i * 5 + 1] = Math.max(-1, Math.min(1, -dy));
      level[i * 5 + 4] = level[i * 5] ** 2 + level[i * 5 + 1] ** 2;
    }
  }

  const mips: Uint8Array[] = [];

  for (let s = size; ; s >>= 1) {
    const bytes = new Uint8Array(s * s * 4);

    for (let i = 0; i < s * s; i++) {
      const [nx, ny, rough2, shade, slope2] = level.subarray(i * 5, i * 5 + 5);
      const lost = Math.max(0, slope2 - nx * nx - ny * ny);

      bytes[i * 4] = toByte(nx * 0.5 + 0.5);
      bytes[i * 4 + 1] = toByte(ny * 0.5 + 0.5);
      bytes[i * 4 + 2] = toByte(Math.sqrt(rough2 + lost));
      bytes[i * 4 + 3] = toByte(shade);
    }
    mips.push(bytes);
    if (s === 1) {
      return mips;
    }
    const half = s >> 1;
    const next = new Float32Array(half * half * 5);

    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        for (let c = 0; c < 5; c++) {
          const a = (2 * y * s + 2 * x) * 5 + c;

          next[(y * half + x) * 5 + c] = (level[a] + level[a + 5] + level[a + s * 5] + level[a + s * 5 + 5]) / 4;
        }
      }
    }
    level = next;
  }
};
