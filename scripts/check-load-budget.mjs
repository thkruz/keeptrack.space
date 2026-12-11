#!/usr/bin/env node
/**
 * Cold-start load-time budget check (issue #586).
 *
 * Serves a built dist/ over localhost, boots it N times in a fresh headless Brave/Chrome/Edge with the CPU
 * throttled 4x (CDP), local TLEs and every remote request blocked, and records the boot phases the app
 * reports through its own readiness flags. The median of each phase is compared with scripts/load-budget.json
 * (baseline median + 15%); any phase over budget exits 1.
 *
 * Phases (ms since navigation start):
 *   dom_ready  DOMContentLoaded end (main bundle download and parse, like the app_ready dom_ready_ms)
 *   catalog    catalog manager holds objects (TLE parse and object cache)
 *   ui_init    uiManagerInit event (plugins loaded, menus built; like ui_init_ms)
 *   ready      keepTrack.isReady (the app_ready load_time_ms moment)
 *   long_task  summed main-thread long tasks up to ready
 *
 * Usage:
 *   node scripts/check-load-budget.mjs [--dist dist] [--profile oss|pro] [--runs 5] [--port 5622]
 *                                      [--throttle 4] [--write-baseline] [--json out.json]
 * Build first: npx tsx ./build/build-manager.ts production --profile=oss --skip-locales   (or npm run build:pro)
 * It is a manual or release check, not part of pre-push: it takes about a minute per profile.
 */
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const BUDGET_FILE = join(here, 'load-budget.json');
const MARGIN = 1.15;
const PHASES = ['dom_ready', 'catalog', 'ui_init', 'ready', 'long_task'];

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);

  return i >= 0 ? args[i + 1] : def;
};
const dist = resolve(opt('dist', join(root, 'dist')));
const profile = opt('profile', 'oss');
const runs = Number(opt('runs', 5));
const port = Number(opt('port', 5622));
const throttle = Number(opt('throttle', 4));
const writeBaseline = args.includes('--write-baseline');
const jsonOut = opt('json', null);

const BROWSERS = [
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];
const executablePath = process.env.KT_BROWSER ?? BROWSERS.find((p) => existsSync(p));

if (!executablePath) {
  console.error('No Chromium browser found. Set KT_BROWSER to a Brave/Chrome/Edge executable.');
  process.exit(2);
}
if (!existsSync(join(dist, 'index.html'))) {
  console.error(`No build at ${dist}. Run the production build first (see the header of this script).`);
  process.exit(2);
}

const { chromium } = createRequire(`${root}/package.json`)('playwright');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary',
};

/** Map of URL path to absolute file for every file under dist. */
function indexDist() {
  const files = new Map();

  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const abs = join(entry.parentPath ?? entry.path, entry.name);

      files.set(`/${relative(dist, abs).split(sep).join('/')}`, abs);
    }
  }

  return files;
}

function serve() {
  const files = indexDist();

  return new Promise((ok, fail) => {
    const server = createServer((req, res) => {
      let rel;

      try {
        rel = decodeURIComponent(String(req.url ?? '/').split(/[?#]/)[0]);
      } catch {
        res.writeHead(400).end();

        return;
      }
      // Only files found by walking dist at startup can be served, so a request path never reaches the filesystem.
      const file = files.get(rel.endsWith('/') ? `${rel}index.html` : rel) ?? files.get(`${rel}/index.html`);

      if (!file) {
        res.writeHead(404).end();

        return;
      }
      res.writeHead(200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
      });
      createReadStream(file).pipe(res);
    });

    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok(server));
  });
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;

  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

async function bootOnce(i) {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });

  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    const errors = [];

    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/settings/settingsOverride.js', (r) => r.fulfill({
      contentType: 'application/javascript',
      body: 'window.settingsOverride = {"isAutoStart":true,"dataSources":{"externalTLEs":"/tle/TLE.txt","externalTLEsOnly":true}};',
    }));
    await page.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname), (r) => r.abort());
    await page.addInitScript(() => {
      window.__lt = [];
      window.__ph = {};
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true });
      let hooked = false;
      const iv = setInterval(() => {
        const k = window.keepTrack;
        const t = Math.round(performance.now());

        if (!k) {
          return;
        }
        if (!window.__ph.catalog && k.api?.getCatalogManager?.()?.objectCache?.length > 0) {
          window.__ph.catalog = t;
        }
        if (!hooked && k.engine?.eventBus) {
          hooked = true;
          k.engine.eventBus.on('uiManagerInit', () => {
            window.__ph.ui_init ??= Math.round(performance.now());
          });
        }
        if (k.isReady) {
          window.__ph.ready = t;
          clearInterval(iv);
        }
      }, 10);
    });
    const cdp = await page.context().newCDPSession(page);

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    await page.goto(`http://127.0.0.1:${port}/?date=2026-12-05T12:00:00Z&rate=1`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.keepTrack?.isReady === true, null, { timeout: 240_000, polling: 200 });
    const r = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const ph = window.__ph;

      return {
        dom_ready: Math.round(nav.domContentLoadedEventEnd),
        catalog: ph.catalog ?? -1,
        ui_init: ph.ui_init ?? -1,
        ready: ph.ready ?? Math.round(performance.now()),
        long_task: window.__lt.filter((x) => x[0] <= (ph.ready ?? Infinity)).reduce((a, x) => a + x[1], 0),
      };
    });

    r.errors = errors.length;
    console.log(`run ${i + 1}/${runs}: ${PHASES.map((p) => `${p}=${r[p]}`).join(' ')} errors=${errors.length}`);

    return r;
  } finally {
    await browser.close();
  }
}

const server = await serve();
const results = [];

try {
  for (let i = 0; i < runs; i++) {
    results.push(await bootOnce(i));
  }
} finally {
  server.close();
}

const med = Object.fromEntries(PHASES.map((p) => [p, median(results.map((r) => r[p]))]));
const spread = Object.fromEntries(PHASES.map((p) => [p, [Math.min(...results.map((r) => r[p])), Math.max(...results.map((r) => r[p]))]]));
const errorRuns = results.filter((r) => r.errors > 0).length;

console.log(`\nprofile=${profile} runs=${runs} throttle=${throttle}x browser=${executablePath.split('/').pop()}`);
console.log('median  ', JSON.stringify(med));
console.log('min,max ', JSON.stringify(spread));
if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify({ profile, runs, throttle, median: med, spread, results }, null, 1));
}

const budgets = existsSync(BUDGET_FILE) ? JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) : {};

if (writeBaseline) {
  budgets[profile] = {
    note: `baseline median of ${runs} runs at ${throttle}x CPU throttle, budget = baseline * ${MARGIN}`,
    baseline: med,
    budget: Object.fromEntries(PHASES.map((p) => [p, Math.round(med[p] * MARGIN)])),
  };
  writeFileSync(BUDGET_FILE, `${JSON.stringify(budgets, null, 2)}\n`);
  console.log(`wrote ${BUDGET_FILE} for profile ${profile}`);
  process.exit(errorRuns ? 1 : 0);
}

const b = budgets[profile]?.budget;

if (!b) {
  console.error(`No budget for profile "${profile}" in ${BUDGET_FILE}. Run once with --write-baseline.`);
  process.exit(2);
}

let failed = errorRuns > 0;

if (errorRuns) {
  console.error(`FAIL: ${errorRuns} run(s) logged page errors`);
}
for (const p of PHASES) {
  const over = med[p] > b[p];

  console.log(`${over ? 'FAIL' : 'ok  '} ${p.padEnd(10)} median ${med[p]} ms, budget ${b[p]} ms`);
  failed ||= over;
}
process.exit(failed ? 1 : 0);
