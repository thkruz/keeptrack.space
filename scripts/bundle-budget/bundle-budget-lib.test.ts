import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { type BundleSizes, budgetFor, findViolations, measureDist } from './bundle-budget-lib';

const base: BundleSizes = {
  entryJsBytes: 6_000_000, entryJsGzip: 1_500_000, entryJsBrotli: 1_200_000,
  totalJsBytes: 19_000_000, totalJsGzip: 5_400_000, totalJsBrotli: 4_500_000, cssBytes: 0, transferGzip: 5_500_000,
};

describe('bundle budget', () => {
  it('adds headroom and rounds up', () => {
    expect(budgetFor(1000, 0.02)).toBe(1020);
    expect(budgetFor(0, 0.02)).toBe(0);
  });

  it('passes at the baseline and at the budget edge', () => {
    expect(findViolations(base, base, 0.02)).toEqual([]);
    expect(findViolations({ ...base, entryJsBytes: 6_120_000 }, base, 0.02)).toEqual([]);
  });

  it('fails when the entry chunk grows by 200 KB', () => {
    const v = findViolations({ ...base, entryJsBytes: base.entryJsBytes + 200_000 }, base, 0.02);

    expect(v.map((x) => x.metric)).toEqual(['entryJsBytes']);
  });

  it('fails when css appears from a zero baseline', () => {
    expect(findViolations({ ...base, cssBytes: 1 }, base, 0.02).map((x) => x.metric)).toEqual(['cssBytes']);
  });

  it('measures the entry once in totals and includes nested chunks and non-JS transfers', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-budget-'));
    const html = '<script src="/js/main.123.js"></script>';
    const entry = 'const entry = 42;'.repeat(200);
    const chunk = 'export default 1;';
    const css = '/* π */';
    const gzip = (s: string) => gzipSync(s, { level: 9 }).length;
    const brotli = (s: string) => brotliCompressSync(s).length;

    try {
      fs.mkdirSync(path.join(dist, 'js', 'chunks'), { recursive: true });
      fs.writeFileSync(path.join(dist, 'index.html'), html);
      fs.writeFileSync(path.join(dist, 'js', 'main.123.js'), entry);
      fs.writeFileSync(path.join(dist, 'js', 'chunks', 'small.js'), chunk);
      fs.writeFileSync(path.join(dist, 'style.css'), css);
      await expect(measureDist(dist)).resolves.toEqual({
        entryJsBytes: Buffer.byteLength(entry),
        entryJsGzip: gzip(entry),
        entryJsBrotli: brotli(entry),
        totalJsBytes: Buffer.byteLength(entry + chunk),
        totalJsGzip: gzip(entry) + gzip(chunk),
        totalJsBrotli: brotli(entry) + brotli(chunk),
        cssBytes: Buffer.byteLength(css),
        transferGzip: gzip(entry) + gzip(chunk) + gzip(html) + gzip(css),
      });
      fs.unlinkSync(path.join(dist, 'js', 'main.123.js'));
      await expect(measureDist(dist)).rejects.toThrow(/main\.123\.js/u);
    } finally {
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

  it('counts shipped JavaScript outside dist/js in the transfer estimate only', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-budget-'));

    fs.mkdirSync(path.join(dist, 'js'));
    fs.mkdirSync(path.join(dist, 'auth'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<script src="./js/main.abc.js"></script>');
    fs.writeFileSync(path.join(dist, 'js', 'main.abc.js'), 'console.log(1);');
    const before = await measureDist(dist);

    fs.writeFileSync(path.join(dist, 'auth', 'popup-callback.def.js'), 'x'.repeat(5000) + Math.random());
    const after = await measureDist(dist);

    fs.rmSync(dist, { recursive: true, force: true });
    expect(after.totalJsBytes).toBe(before.totalJsBytes);
    expect(after.transferGzip).toBeGreaterThan(before.transferGzip);
  });
});
