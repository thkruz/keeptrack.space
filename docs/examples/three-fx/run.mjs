#!/usr/bin/env node
/**
 * Draws an example page of a three.js effect without a window, on WebGPU and on WebGL2, and checks it.
 *   node docs/examples/three-fx/run.mjs <page.ts> --out <folder> [--query "view=low&t=3"] [--quality low] [--size 1280x720]
 *   node docs/examples/three-fx/run.mjs <page.ts> --serve <port>
 * --static <folder> serves files of a folder at /files/. If it has an index.html, --serve opens that first.
 * Exit code 1: page error, blank picture, wrong graphics API, or a leak.
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const KNOWN = ['out', 'query', 'quality', 'size', 'serve', 'static'];
const USAGE = 'usage: run.mjs <page.ts> (--out <folder> | --serve <port>) [--query q] [--quality level] [--size WxH] [--static folder]';

const parse = (args) => {
  const options = {};
  let page = null;

  for (let i = 0; i < args.length; i++) {
    const name = args[i].startsWith('--') ? args[i].slice(2) : null;

    if (name === null && page === null) {
      page = args[i];
    } else if (name !== null && KNOWN.includes(name) && args[i + 1]) {
      options[name] = args[++i];
    } else {
      throw new Error(`Unknown option ${args[i]}\n${USAGE}`);
    }
  }
  if (!page || !existsSync(page) || (!options.out && !options.serve)) {
    throw new Error(USAGE);
  }

  return { page, options };
};

const bundle = async (page) => {
  const result = await build({
    entryPoints: [resolve(page)],
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    sourcemap: 'inline',
    tsconfig: join(ROOT, 'tsconfig.base.json'),
    logLevel: 'warning',
    metafile: true,
  });
  /** An example proves that the effect works alone, so code of the app in it is an error. */
  const foreign = Object.keys(result.metafile.inputs).filter(
    (file) => !/node_modules\/|^docs\/examples\/three-fx\/|^src\/engine\/rendering\/three\/fx\/|^src\/plugin-api\/three-fx\.ts$|^src\/plugins-pro\/(?:docs|shared)\/three-fx\//u.test(file)
  );

  if (foreign.length > 0) {
    throw new Error(`The page contains code of the app:\n${foreign.join('\n')}`);
  }

  return result.outputFiles[0].text;
};

const serve = (code, port, files) =>
  new Promise((done, fail) => {
    const root = files && resolve(files);
    const server = createServer((request, response) => {
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const file = root && path.startsWith('/files/') ? resolve(root, path.slice(7)) : null;

      if (path === '/' && !request.url.includes('?') && root && existsSync(join(root, 'index.html'))) {
        // The files bring their own list of what there is to see.
        response.writeHead(302, { location: '/files/index.html' }).end();
      } else if (path === '/') {
        response.setHeader('content-type', 'text/html');
        response.end('<!doctype html><title>three.js effect</title><style>body{background:#000;overflow:hidden}</style><script type="module" src="/page.js"></script>');
      } else if (path === '/page.js') {
        response.setHeader('content-type', 'text/javascript');
        response.end(code);
      } else if (file?.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) {
        createReadStream(file).pipe(response);
      } else {
        response.statusCode = path === '/favicon.ico' ? 204 : 404;
        response.end();
      }
    });

    server.on('error', fail);
    server.listen(port, '127.0.0.1', () => done(server));
  });

/** Share of the pixels that have the most common color: 1 is a blank picture. */
const flatShare = (page, png) =>
  page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');

    context.drawImage(image, 0, 0);
    const pixels = new Uint32Array(context.getImageData(0, 0, image.width, image.height).data.buffer);
    const counts = new Map();

    for (const pixel of pixels) {
      counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
    }

    let most = 0;

    // Not Math.max(...): a detailed picture has more colors than a call can have arguments.
    for (const count of counts.values()) {
      most = Math.max(most, count);
    }

    return most / pixels.length;
  }, png.toString('base64'));

const check = async (browser, address, backend, { out, query = 't=2', quality = 'high', size = '1280x720' }, name) => {
  const [width, height] = size.split('x').map(Number);
  const page = await browser.newPage({ viewport: { width, height } });
  const problems = [];

  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' || /THREE\.|WebGPU/u.test(message.text())) {
      problems.push(`${message.type()}: ${message.text().slice(0, 600)}`);
    }
  });
  await page.goto(`${address}/?${query}&quality=${quality}&two=1${backend === 'webgl2' ? '&gl=1' : ''}`);
  await page.waitForFunction(() => window.example?.isReady || window.example?.error, null, { timeout: 90_000 }).catch((error) => problems.push(`never ready: ${error.message.split('\n')[0]}`));
  const file = join(out, `${name}-${backend}-${quality}.png`);
  const png = await page.screenshot();

  writeFileSync(file, png);
  const blank = await flatShare(page, png);
  const report = await page.evaluate(() => (window.example?.error ? { error: window.example.error } : window.example?.finish())).catch((error) => ({ error: error.message }));

  if (report?.error) {
    problems.push(report.error);
  } else {
    if (report?.backend !== backend) {
      problems.push(`wanted ${backend}, got ${report?.backend}`);
    }
    if (report?.leaked.textures > 0 || report?.leaked.geometries > 0) {
      problems.push(`not freed: ${JSON.stringify(report.leaked)}`);
    }
  }
  if (blank > 0.995) {
    problems.push(`blank picture (${(blank * 100).toFixed(1)}% one color)`);
  }
  await page.close();

  return { file, ...report, blank: Number(blank.toFixed(3)), problems: [...new Set(problems)] };
};

const { page, options } = parse(process.argv.slice(2));
const code = await bundle(page);
const server = await serve(code, Number(options.serve ?? 0), options.static);
const address = `http://127.0.0.1:${server.address().port}`;

if (options.serve) {
  const hasStart = options.static && existsSync(join(resolve(options.static), 'index.html'));

  console.log(hasStart ? `${address}/` : `${address}/?quality=high`);
} else {
  mkdirSync(options.out, { recursive: true });
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--mute-audio'],
  });
  let failed = false;

  for (const backend of ['webgpu', 'webgl2']) {
    const result = await check(browser, address, backend, options, basename(page, '.ts'));

    failed ||= result.problems.length > 0;
    console.log(JSON.stringify(result, null, 1));
  }
  // Closing can hang on Windows; the process ends either way.
  await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 3000))]);
  process.exit(failed ? 1 : 0);
}
