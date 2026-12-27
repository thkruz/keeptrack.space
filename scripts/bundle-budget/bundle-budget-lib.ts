import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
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

const gz = promisify(gzip);
const br = promisify(brotliCompress);

/** The entry chunk is the script that dist/index.html loads from js/ (hashed name, so found by reading the html). */
export const findEntryFile = (dist: string): string => {
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf-8');
  const m = /<script[^>]*\ssrc="\.?\/?(js\/main\.[\w.]+\.js)"/u.exec(html);

  if (!m) {
    throw new Error('bundle-budget: dist/index.html has no js/main.*.js script tag');
  }

  return path.join(dist, m[1]);
};

export const measureDist = async (dist: string): Promise<BundleSizes> => {
  const entry = findEntryFile(dist);
  const jsDir = path.join(dist, 'js') + path.sep;
  const files = walk(dist).filter((file) => /\.(?:js|css|html)$/u.test(file));

  if (!files.includes(entry)) throw new Error(`Missing bundle entry: ${entry}`);

  // Start the largest chunks first and bound concurrent Brotli memory. Keep
  // zlib settings identical to the baselines and reuse each file's byte counts.
  const pending = files.map((file) => ({ file, size: fs.statSync(file).size })).sort((a, b) => a.size - b.size);
  const sizes: BundleSizes = {
    entryJsBytes: 0, entryJsGzip: 0, entryJsBrotli: 0,
    totalJsBytes: 0, totalJsGzip: 0, totalJsBrotli: 0,
    cssBytes: 0, transferGzip: 0,
  };

  const worker = async () => {
    for (let item = pending.pop(); item; item = pending.pop()) {
      const { file } = item;
      const bytes = fs.readFileSync(file);
      const gzipBytes = (await gz(bytes, { level: 9 })).length;

      sizes.transferGzip += gzipBytes;
      if (file.endsWith('.css')) sizes.cssBytes += bytes.length;
      // Popup callbacks, service workers and settings outside js/ count only toward transfer.
      if (!file.startsWith(jsDir) || !file.endsWith('.js')) continue;

      const brotliBytes = (await br(bytes)).length;

      sizes.totalJsBytes += bytes.length;
      sizes.totalJsGzip += gzipBytes;
      sizes.totalJsBrotli += brotliBytes;
      if (file === entry) {
        sizes.entryJsBytes = bytes.length;
        sizes.entryJsGzip = gzipBytes;
        sizes.entryJsBrotli = brotliBytes;
      }
    }
  };

  await Promise.all(Array.from({ length: 4 }, worker));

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
