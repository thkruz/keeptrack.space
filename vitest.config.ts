import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import os from 'node:os';
import path from 'path';
import { defineConfig } from 'vitest/config';

const packageJson = JSON.parse(readFileSync('./package.json', 'utf-8'));

/*
 * The plugins-pro submodule keeps developer tooling (generators, media
 * pipelines, local datasets) alongside its plugin code. Those directories are
 * not shipped app code and are excluded from the coverage ratchet via a list
 * the submodule owns, so their names stay private. OSS checkouts have an
 * empty submodule and get an empty list.
 */
let pluginsProCoverageExcludes: string[] = [];

try {
  pluginsProCoverageExcludes = JSON.parse(readFileSync('./src/plugins-pro/coverage-exclude.json', 'utf-8'));
} catch {
  pluginsProCoverageExcludes = [];
}

// Linked checkouts are separate projects. Vitest scans hidden directories independently of Git.
const worktreeGlob = '**/.worktrees/**';

const PLUGINS_PRO_STUB_ID = '\0virtual:plugins-pro-stub';

// A full run loads the machine, so tests and hooks get more time. This is an environment variable
// because Vitest does not pass --hookTimeout on to the projects.
const isLoadedRun = Boolean(process.env.CI || process.env.KEEPTRACK_FULL_TEST_RUN);

export const baseConfig = defineConfig({
  define: {
    __VERSION__: JSON.stringify(packageJson.version),
    __VERSION_DATE__: JSON.stringify(new Date().toISOString()),
    __COMMIT_HASH__: JSON.stringify(execSync('git rev-parse --short HEAD').toString().trim()),
    __IS_PRO__: JSON.stringify(false),
    __EDITION__: JSON.stringify('oss'),
    __PRODUCT_SCOPE__: JSON.stringify('solar-system'),
    __PROPAGATOR_BACKEND__: JSON.stringify('sgp4'),
    __DEV_API_KEY__: JSON.stringify(''),
    __TURNSTILE_SITE_KEY__: JSON.stringify(''),
  },
  plugins: [
    {
      name: 'stub-plugins-pro',
      enforce: 'pre',
      async resolveId(id, importer) {
        if (!id.includes('plugins-pro/')) {
          return null;
        }

        const resolved = await this.resolve(id, importer, { skipSelf: true });

        if (resolved) {
          return resolved;
        }

        return PLUGINS_PRO_STUB_ID;
      },
      load(id) {
        if (id === PLUGINS_PRO_STUB_ID) {
          return 'export default {};';
        }

        return null;
      },
    },
  ],
  test: {
    /*
     * Cap fork concurrency. The default (one fork per logical core - 32 on the
     * dev box) makes the initial worker burst exceed what Windows will commit,
     * and forks die semi-randomly with "Zone Allocation failed - process out
     * of memory" at a few hundred MB of JS heap, failing the pre-push run.
     * 12 forks bounds peak memory; CI runners (2-4 cores) are unaffected.
     */
    maxWorkers: Math.min(12, Math.max(1, os.availableParallelism() - 1)),
    /*
     * The CI coverage run is ~8x slower than a local run: plugin smoke tests
     * that take well under a second here take 4-9 s there and trip the 5 s
     * default. Keep the defaults locally so a real hang still fails fast.
     */
    testTimeout: isLoadedRun ? 30_000 : 5_000,
    hookTimeout: isLoadedRun ? 30_000 : 10_000,
    environment: 'jsdom',
    environmentOptions: { jsdom: { html: readFileSync('./public/index.html', 'utf8'), url: 'https://app.keeptrack.space' } },
    globals: true,
    setupFiles: ['./test/polyfills.js', './src/engine/keeptrack-ootk.ts', './test/vitest-setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['lcov', 'html', 'text'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        worktreeGlob,
        'node_modules/**',
        // 'node_modules/**' is root-relative and misses the copy inside the
        // plugins-pro submodule, which has its own package.json.
        '**/node_modules/**',
        'src/lib/external/**',
        'test/**',
        'dist/**',
        'src/engine/ootk/**',
        'vendor/**',
        '**/*.d.ts',
        '**/*.test.ts',
        '**/*.test.js',
        '**/*.spec.ts',
        '**/*.spec.tsx',
        '**/__tests__/**',
        '**/test.ts',
        '**/test.js',
        '**/*.stories.ts',
        '**/*.stories.js',
        // Third-party external plugins are not held to the host coverage ratchet.
        'src/plugins-external/**',
        // Pro developer tooling (list owned by the submodule; empty for OSS).
        ...pluginsProCoverageExcludes,
      ],
      reportOnFailure: true,
      // Re-baselined 2026-08-03 after excluding pro dev tooling from the denominator
      // (it had dragged the gate below threshold as tooling moved under src/). Actuals:
      // lines 72.41 / statements 72.39 / functions 73.37 / branches 58.86 â€” ratchet
      // upward as coverage climbs.
      thresholds: {
        statements: 72,
        branches: 58,
        functions: 73,
        lines: 72,
      },
    },
    include: ['**/?(*.)+(test).?(m)[jt]s?(x)'],
    exclude: [
      // Retained private QA workspaces junction the source tree; never rediscover tests there.
      'docs-local/**',
      worktreeGlob,
      '**/.stryker-tmp*/**',
      'node_modules/**',
      '**/node_modules/**',
      // Private MCP harness tests use node:test and run separately.
      'src/plugins-pro/scripts/browser-agent/*.test.js',
      // Pro mesh-geometry checks use node:test and run with node --test.
      'src/plugins-pro/scripts/public-payloads/*.test.mjs',
      'offline/**',
      'vendor/**',
      'dist/**',
      'src/admin/**',
      'src/engine/ootk/**',
      // External plugin tests run in the plugin's own repo CI, not the host suite.
      'src/plugins-external/**',
      // Standalone MIT packages (embed-sdk, -client, -relay) carry their own vitest config and
      // environment; run them with `npm run test:packages`, not under the app's setup.
      'packages/**',
      // Bare "test.ts" files are CLI commands/tooling (e.g. the plugin CLI's
      // `test` command), not vitest suites. Real tests are named "*.test.ts".
      '**/test.ts',
      // CI helper scripts (e.g. the plugins-pro supgp logic tests) use Node's
      // built-in `node:test` runner and run in their own repo CI, not vitest.
      '**/.github/**',
    ],
  },
  resolve: {
    alias: {
      '@app': path.resolve(__dirname, './src'),
      '@engine': path.resolve(__dirname, './src/engine'),
      '@ootk': path.resolve(__dirname, './src/engine/ootk'),
      '@plugins-pro': path.resolve(__dirname, './src/plugins-pro'),
      '@plugins-external': path.resolve(__dirname, './src/plugins-external'),
      '@public': path.resolve(__dirname, './public'),
      '@css': path.resolve(__dirname, './public/css'),
      '@test': path.resolve(__dirname, './test'),
      '@wallpapers': path.resolve(__dirname, './src/app/ui/default-wallpapers.ts'),
      // Public plugin facade (docs/plugin-api.md). The `/testing` entry must come
      // first: aliases match in order and the bare key also matches `<key>/...`.
      '@keeptrack/plugin-api/analysis': path.resolve(__dirname, './src/plugin-api/analysis.ts'),
      '@keeptrack/plugin-api/catalog': path.resolve(__dirname, './src/plugin-api/catalog.ts'),
      '@keeptrack/plugin-api/internal': path.resolve(__dirname, './src/plugin-api/internal.ts'),
      '@keeptrack/plugin-api/rendering': path.resolve(__dirname, './src/plugin-api/rendering.ts'),
      '@keeptrack/plugin-api/storage': path.resolve(__dirname, './src/plugin-api/storage.ts'),
      '@keeptrack/plugin-api/three-fx': path.resolve(__dirname, './src/plugin-api/three-fx.ts'),
      '@keeptrack/plugin-api/three': path.resolve(__dirname, './src/plugin-api/three.ts'),
      '@keeptrack/plugin-api/worker': path.resolve(__dirname, './src/plugin-api/worker.ts'),
      '@keeptrack/plugin-api/testing': path.resolve(__dirname, './src/plugin-api/testing.ts'),
      '@keeptrack/plugin-api': path.resolve(__dirname, './src/plugin-api/index.ts'),
      // Bare `ootk` (used by external plugins) resolves to the in-tree submodule.
      ootk: path.resolve(__dirname, './src/engine/ootk/src/main.ts'),
      // KLGS runs its own tests; only its source is used here.
      '@klgs/passes': path.resolve(__dirname, './vendor/klgs/packages/passes/src'),
    },
  },
});

// New tests default to the app fixture. Only listed files run without it.
const nodeFiles: string[] = JSON.parse(readFileSync('./test/node-test-files.json', 'utf8'));
const defaultDomFiles: string[] = JSON.parse(readFileSync('./test/dom-test-files.json', 'utf8'));
const proList = './src/plugins-pro/node-test-files.json';

if (existsSync(proList)) {
  const proFiles: string[] = JSON.parse(readFileSync(proList, 'utf8'));

  nodeFiles.push(...proFiles.map((file) => `src/plugins-pro/${file}`));
}

const { include, setupFiles, environment, environmentOptions, ...sharedTestOptions } = baseConfig.test!;

export function createHostConfig(nodeExcludes: string[] = [], scopedDomFiles: string[] = [], ciForkFiles?: string[]) {
  const domFiles = [...defaultDomFiles, ...scopedDomFiles];
  const app = { environment, environmentOptions, setupFiles };
  const exclude = [...nodeFiles, ...domFiles];
  // Keep Node and plain JSDOM on their regular forks. Only CI reuses processes
  // for the larger app fixture, with a fresh VM context for each eligible file.
  const appProjects = ciForkFiles
    ? [
        { extends: true as const, test: { ...app, name: 'app', pool: 'vmForks' as const, include, exclude: [...exclude, ...ciForkFiles] } },
        { extends: true as const, test: { ...app, name: 'app-forks', pool: 'forks' as const, include: ciForkFiles, exclude } },
      ]
    : [{ extends: true as const, test: { ...app, name: 'app', include, exclude } }];

  return defineConfig({
    ...baseConfig,
    test: {
      ...sharedTestOptions,
      projects: [
        { extends: true, test: { name: 'node', environment: 'node', include: nodeFiles, exclude: nodeExcludes } },
        {
          extends: true,
          test: { name: 'dom', environment: 'jsdom', environmentOptions: { jsdom: { url: 'https://app.keeptrack.space' } }, include: domFiles },
        },
        ...appProjects,
      ],
    },
  });
}

export default createHostConfig();
