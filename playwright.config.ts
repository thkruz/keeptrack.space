import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { viewportUse } from './test/e2e/viewports';

// Use SwiftShader software GL in CI (no GPU available); real GPU locally for headed mode
const chromiumArgs = process.env.CI
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl']
  : ['--enable-webgl'];

// Port of the server under test. A runner that builds its own dist/ sets KEEPTRACK_DEV_PORT so it never
// touches the shared dev server on 5544 (build/dev-server.ts reads the same variable).
const PORT = Number(process.env.KEEPTRACK_DEV_PORT ?? 5544);
const smokeBuild = Boolean(process.env.KEEPTRACK_SMOKE_DIR);
const localBrowser = smokeBuild && process.platform === 'win32' ? [
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync) : undefined;

export default defineConfig({
  testDir: './src',
  testMatch: '**/__tests__/*.spec.ts',
  // Screenshot baselines and perf gates are tagged @local: they depend on this machine's GPU,
  // so CI (SwiftShader) never runs them.
  ...(process.env.CI ? { grepInvert: /@local/u } : {}),
  // No-op unless E2E_COVERAGE=1; clears/generates the monocart V8 coverage report.
  globalSetup: './test/e2e/coverage-setup.ts',
  globalTeardown: './test/e2e/coverage-teardown.ts',
  fullyParallel: !process.env.CI,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // 2 locally (the @local screenshot gates): measured on an idle machine, menu-baselines + layout-invariants at 4 workers
  // failed 2 of 3 runs on timeouts; at 2 workers they passed 3 of 3. At 6 workers a menu took 35 s against a 15 s limit.
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? 'github' : 'html',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Keep production API requests visible to the shared fixture's local-only guard.
    serviceWorkers: 'block',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...viewportUse('desktop'),
        launchOptions: {
          args: chromiumArgs,
          executablePath: localBrowser,
        },
      },
    },
    // Viewport projects (#614) run only specs tagged @viewports, so functional specs do not triple.
    // Sizes come from test/e2e/viewports.json; the phone user agent switches the app into mobile mode.
    {
      name: 'laptop',
      grep: /@viewports/u,
      use: {
        ...devices['Desktop Chrome'],
        ...viewportUse('laptop'),
        launchOptions: { args: chromiumArgs, executablePath: localBrowser },
      },
    },
    {
      name: 'phone',
      grep: /@viewports/u,
      use: {
        ...devices['Desktop Chrome'],
        ...viewportUse('phone'),
        launchOptions: { args: chromiumArgs, executablePath: localBrowser },
      },
    },
    // 360 px phone (#614): only specs tagged @narrow, the core chrome checks.
    {
      name: 'phone-narrow',
      grep: /@narrow/u,
      use: {
        ...devices['Desktop Chrome'],
        ...viewportUse('phone-narrow'),
        launchOptions: { args: chromiumArgs, executablePath: localBrowser },
      },
    },
  ],
  webServer: {
    command: 'npm run start:ci',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI && !smokeBuild,
    timeout: 30_000,
  },
});
