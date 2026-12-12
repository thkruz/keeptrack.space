import { brotliCompressSync, gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

export interface BundleSizes {
  entryJsBytes: number;
  entryJsGzip: number;
  entryJsBrotli: number;
  totalJsBytes: number;
  totalJsGzip: number;
  totalJsBrotli: number;
  /** Standalone .css files in dist/. The app injects its CSS through the JS bundle, so 0 is normal. */
  cssBytes: number;
  /** gzip of every shipped js, css and html file summed: the transfer-size estimate. */
  transferGzip: number;
}

export interface BudgetFile {
  /** Fractional headroom added to each baseline value to get its budget. */
  headroom: number;
  profiles: Record<string, { measuredOn: string; baseline: BundleSizes }>;
}

export interface Violation {
  metric: keyof BundleSizes;
  baseline: number;
  budget: number;
  actual: number;
}

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

const gz = (b: Buffer): number => gzipSync(b, { level: 9 }).length;
const br = (b: Buffer): number => brotliCompressSync(b).length;

/** The entry chunk is the script that dist/index.html loads from js/ (hashed name, so found by reading the html). */
export const findEntryFile = (dist: string): string => {
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf-8');
  const m = /<script[^>]*\ssrc="\.?\/?(js\/main\.[\w.]+\.js)"/u.exec(html);

  if (!m) {
    throw new Error('bundle-budget: dist/index.html has no js/main.*.js script tag');
  }

  return path.join(dist, m[1]);
};

export const measureDist = (dist: string): BundleSizes => {
  const entry = fs.readFileSync(findEntryFile(dist));
  const js = walk(path.join(dist, 'js')).filter((f) => f.endsWith('.js'));
  const css = walk(dist).filter((f) => f.endsWith('.css'));
  const html = walk(dist).filter((f) => f.endsWith('.html'));
  const sizes: BundleSizes = {
    entryJsBytes: entry.length,
    entryJsGzip: gz(entry),
    entryJsBrotli: br(entry),
    totalJsBytes: 0,
    totalJsGzip: 0,
    totalJsBrotli: 0,
    cssBytes: 0,
    transferGzip: 0,
  };

  for (const f of js) {
    const b = fs.readFileSync(f);

    sizes.totalJsBytes += b.length;
    sizes.totalJsGzip += gz(b);
    sizes.totalJsBrotli += br(b);
  }
  sizes.transferGzip = sizes.totalJsGzip;
  // Shipped JavaScript outside dist/js (Pro auth popup callback, service worker, settings, wasm loaders) counts
  // toward the transfer estimate; totalJs* stays scoped to dist/js.
  const jsDir = path.join(dist, 'js') + path.sep;
  const otherJs = walk(dist).filter((f) => f.endsWith('.js') && !f.startsWith(jsDir));

  for (const f of [...otherJs, ...css, ...html]) {
    const b = fs.readFileSync(f);

    sizes.transferGzip += gz(b);
    if (f.endsWith('.css')) {
      sizes.cssBytes += b.length;
    }
  }

  return sizes;
};

export const budgetFor = (baseline: number, headroom: number): number => Math.ceil(baseline * (1 + headroom));

export const findViolations = (actual: BundleSizes, baseline: BundleSizes, headroom: number): Violation[] =>
  (Object.keys(baseline) as (keyof BundleSizes)[])
    .map((metric) => ({ metric, baseline: baseline[metric], budget: budgetFor(baseline[metric], headroom), actual: actual[metric] }))
    .filter((v) => v.actual > v.budget);

export const kib = (n: number): string => `${(n / 1024).toFixed(1)} KiB`;

export const summaryTable = (profile: string, actual: BundleSizes, baseline: BundleSizes | undefined, headroom: number): string => {
  const rows = (Object.keys(actual) as (keyof BundleSizes)[]).map((k) => {
    if (!baseline) {
      return `| ${k} | ${kib(actual[k])} | n/a | n/a | n/a |`;
    }
    const budget = budgetFor(baseline[k], headroom);
    const delta = actual[k] - baseline[k];

    return `| ${k} | ${kib(actual[k])} | ${kib(baseline[k])} | ${kib(budget)} | ${delta >= 0 ? '+' : ''}${kib(delta)}${actual[k] > budget ? ' OVER' : ''} |`;
  });

  return [`### Bundle size (${profile})`, '', '| metric | actual | baseline | budget | delta |', '| --- | --- | --- | --- | --- |', ...rows, ''].join('\n');
};
