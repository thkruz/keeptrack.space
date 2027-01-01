// src/scripts/build.ts
/* eslint-disable no-process-exit */
import { MultiCompiler, MultiRspackOptions, MultiStats, rspack, StatsCompilation } from '@rspack/core';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BuildError, ConsoleStyles, ErrorCodes, handleBuildError, logWithStyle } from './lib/build-error';
import { COMPILER_CACHE_DIR, pruneCompilerCache } from './lib/cache-pruner';
import { BuildConfig, ConfigManager } from './lib/config-manager';
import { assertNoApiKeyInDist } from './lib/dev-api-key';
import { assertNoGameInDist } from './lib/game-files';
import { assertInScope } from './lib/product-scope';
import { FileSystemManager } from './lib/filesystem-manager';
import { buildDirectory } from './lib/build-directory';
import { reporter } from './lib/reporter';
import { uploadSourceMapsFromEnv } from './lib/sourcemap-upload';
import { assertNoSourceMaps, relocateSourceMaps, shouldKeepSourceMaps, SOURCEMAP_DIR } from './lib/sourcemap-policy';
import { VersionManager } from './lib/version-manager';
import { WebpackManager } from './webpack-manager';

/** Human-friendly step labels for the named compiler children. */
const COMPILER_LABELS: Record<string, string> = {
  MainFiles: 'Compile main app',
  WebWorkers: 'Compile web workers',
  AuthFiles: 'Compile auth pages',
};

/** Number of individual assets listed in the final summary table. */
const ASSET_TABLE_ROWS = 8;

class BuildManager {
  /**
   * Main build process
   */
  static build() {
    const startedAt = Date.now();

    try {
      // Initialize utilities
      const fileManager = new FileSystemManager(import.meta.url);
      const configManager = new ConfigManager();
      const versionManager = new VersionManager(fileManager);

      // In legacy .env mode, ensure .env exists before loading config
      const isProfileMode = process.argv.some((arg) => arg.startsWith('--profile='));

      if (!isProfileMode && !fileManager.fileExists('./.env')) {
        fileManager.copyFile('./.env.example', './.env', { force: false });
        logWithStyle('.env file not found, copied from .env.example', ConsoleStyles.WARNING);
      }

      // Load configuration (pass rootDir so ProfileLoader can find configs/)
      const config = configManager.loadConfig(process.argv.slice(2), fileManager.rootDir);
      const appVersion = JSON.parse(fileManager.readFile('./package.json')).version as string;

      reporter.banner('KeepTrack', `v${appVersion} · ${config.edition} · ${config.mode}`);

      reporter.phase('Prepare dist', () => fileManager.prepareBuildDirectory(buildDirectory));

      reporter.phase('Prune compiler cache', () => pruneCompilerCache(resolve(COMPILER_CACHE_DIR)), ({ removed, kept }) => `${removed} removed, ${kept} kept`);

      reporter.phase('Copy static assets', () => {
        fileManager.copyTopLevelFiles('./public', buildDirectory);

        // Copy resource directories
        const resourceDirs = ['img/favicons', 'img/pwa', 'img/achievements', 'img/flag-atlas', 'img/help', 'data', 'meshes', 'res', 'settings', 'simulation', 'textures', 'tle', 'vendor/basis'];

        resourceDirs.filter((dir) => !config.excludeStaticDirs?.includes(dir)).forEach((dir) => {
          fileManager.copyDirectory(`public/${dir}`, `${buildDirectory}/${dir}`, { recursive: true });
        });

        // Copy pro examples if available
        fileManager.copyDirectory('src/plugins-pro/examples', `${buildDirectory}/examples`, { isOptional: true, recursive: true });

        /*
         * Bundle the USSF Astro Standards Sgp4Prop WebAssembly artifacts for Pro
         * builds only. They live in the proprietary plugins-pro submodule
         * (src/plugins-pro/wasm/sgp4prop/) together with LICENSE.txt (the USSF
         * Open Source Agreement), which is copied alongside so a copy of the
         * Agreement travels with each distribution (Agreement 3.A.1). OSS builds
         * ship without them and fall back to ootk's pure-TypeScript SGP4.
         */
        if (config.isPro) {
          fileManager.copyDirectory('src/plugins-pro/wasm/sgp4prop', `${buildDirectory}/wasm/sgp4prop`, { isOptional: true, recursive: true });
        }

        // Copy profile-specific runtime files (not bundled by webpack)
        if (config.settingsPath && config.settingsPath !== 'public/settings/settingsOverride.js') {
          fileManager.copyFile(config.settingsPath, `${buildDirectory}/settings/settingsOverride.js`, { force: true });
        }
        if (config.favIconPath && config.favIconPath !== 'public/img/favicons/favicon.ico') {
          fileManager.copyFile(config.favIconPath, `${buildDirectory}/img/favicons/favicon.ico`, { force: true });
        }
      });

      /*
       * Every npm script and CI step runs generate-translation.ts immediately before
       * this (via prebuild or an explicit chain), which already merges all locale
       * files into src/locales. Those callers pass --skip-locales so the ~2,000
       * .src.json files are not re-read and re-merged a second time per build.
       */
      if (process.argv.includes('--skip-locales')) {
        reporter.skip('Locales', 'pre-merged by generate-translation');
      } else if (config.isPro) {
        reporter.phase('Merge locales', () => fileManager.mergeLocales('src', 'src/plugins-pro'), (result) => `${result.languages} languages`);
      } else {
        reporter.phase('Compile locales', () => fileManager.compileLocales('src'));
      }

      reporter.phase('Update version', () => {
        versionManager.updateVersionReferences('./package.json');
        versionManager.updateServiceWorkerVersion('./package.json');
      }, () => `v${appVersion}`);

      // Generate webpack configuration
      const webpackConfig = WebpackManager.createConfig(config) as MultiRspackOptions;

      // Create compiler
      const compiler = rspack(webpackConfig);

      if (!compiler) {
        throw new BuildError('Failed to create compiler', ErrorCodes.COMPILER_CREATION);
      }

      // Run the compiler
      if (config.isWatch) {
        logWithStyle('Watching for changes...', ConsoleStyles.INFO);
        BuildManager.watchCompilers(compiler);
      } else {
        BuildManager.runCompilers(compiler, startedAt, config);
      }
    } catch (error) {
      handleBuildError(error);
    }
  }

  /**
   * Handles compiler results
   */
  static handleCompilerResults(err: Error | null, stats?: MultiStats) {
    // The progress bar line must not survive into the results output
    reporter.clearProgress();

    if (err) {
      handleBuildError(err, false);

      return;
    }

    const hasErrors = stats?.hasErrors();

    if (hasErrors && stats) {
      console.log(
        stats.toString({
          cached: false,
          colors: true,
          assets: false,
          chunks: false,
          chunkModules: false,
          chunkOrigins: false,
          errors: true,
          errorDetails: true,
          hash: false,
          modules: false,
          timings: false,
          warnings: false,
          version: false,
          children: false,
          reasons: false,
          source: false,
        }),
      );

      BuildManager.hintExternalPluginFailure(stats);
    }
  }

  /**
   * When a compile error originates in an installed third-party plugin, point the
   * user at the plugin CLI instead of leaving them to decode an engine-internal
   * stack from code they did not write.
   */
  private static hintExternalPluginFailure(stats: MultiStats) {
    const errorsText = JSON.stringify(stats.toJson({ errors: true, all: false }).children ?? []);
    const names = new Set<string>();
    const re = /src[\\/]plugins-external[\\/]([^\\/"]+)/gu;
    let m: RegExpExecArray | null = re.exec(errorsText);

    while (m !== null) {
      names.add(m[1]);
      m = re.exec(errorsText);
    }

    for (const name of names) {
      logWithStyle(
        `External plugin "${name}" failed to compile. Try "npm run plugin -- update ${name}" or "npm run plugin -- remove ${name}".`,
        ConsoleStyles.WARNING,
      );
    }
  }

  /**
   * Sets up watch mode for the compilers
   */
  static watchCompilers(compilers: MultiCompiler) {
    let isFirstBuild = true;

    compilers.watch({}, (err: Error | null, stats?: MultiStats) => {
      BuildManager.handleCompilerResults(err, stats);

      if (!err && stats && !stats.hasErrors()) {
        const children = stats.toJson({ assets: false, timings: true, modules: false, chunks: false, errors: false, warnings: false }).children ?? [];
        const slowest = Math.max(...children.map((child) => child.time ?? 0), 0);

        reporter.rebuilt(slowest, isFirstBuild ? 'built' : 'rebuilt');
        isFirstBuild = false;
      } else {
        logWithStyle('Rebuild failed', ConsoleStyles.ERROR);
      }
    });

    // Setup process signal handlers for graceful shutdown
    BuildManager.setupSignalHandlers();
  }

  /**
   * Runs the compilers once
   */
  static runCompilers(compilers: MultiCompiler, startedAt: number, config: BuildConfig) {
    compilers.run((err: Error | null, stats?: MultiStats) => {
      BuildManager.handleCompilerResults(err, stats);

      const failed = Boolean(err) || Boolean(stats?.hasErrors());

      // Close the compiler to let the process exit
      compilers.close((closeErr: Error | null) => {
        if (closeErr) {
          handleBuildError(closeErr, false);
        }

        if (failed || closeErr) {
          // A failed compile must exit non-zero so CI catches it here rather than
          // serving an app-less dist to the downstream smoke tests.
          logWithStyle('Build failed.', ConsoleStyles.ERROR);
          process.exit(1);
        }

        try {
          assertNoApiKeyInDist(resolve(buildDirectory), config.mode, config.isWatch, `./${config.envFilePath}`);
        } catch (guardErr) {
          logWithStyle((guardErr as Error).message, ConsoleStyles.ERROR);
          process.exit(1);
        }

        try {
          // Coverage builds inline their maps on purpose and are never deployed.
          if (config.mode === 'production' && !config.isWatch && process.env.COVERAGE !== '1') {
            if (shouldKeepSourceMaps()) {
              const moved = relocateSourceMaps(buildDirectory, SOURCEMAP_DIR);

              logWithStyle(`Moved ${moved} source map(s) to ${SOURCEMAP_DIR}/ (outside the deployed directory)`, ConsoleStyles.INFO);
            }
            assertNoSourceMaps(resolve(buildDirectory));
            // After the maps moved out: they quote the source, with the lines this build leaves out.
            assertNoGameInDist(resolve(buildDirectory), config.edition);
            assertInScope(resolve(buildDirectory), config.productScope);
          }
        } catch (guardErr) {
          logWithStyle((guardErr as Error).message, ConsoleStyles.ERROR);
          process.exit(1);
        }

        BuildManager.printBuildSummary(stats, startedAt);

        if (config.mode === 'production' && !config.isWatch && process.env.COVERAGE !== '1') {
          // Never fails the build: a telemetry outage must not block a deploy. It logs loudly instead.
          void uploadSourceMapsFromEnv({ mapsDir: resolve(SOURCEMAP_DIR), version: BuildManager.readVersion_() });
        }
      });
    });
  }

  private static readVersion_(): string {
    return JSON.parse(readFileSync(resolve('package.json'), 'utf-8')).version;
  }

  /**
   * Prints per-compiler timings, the largest emitted assets with their gzip
   * sizes, and the total build duration.
   */
  static printBuildSummary(stats: MultiStats, startedAt: number) {
    const children: StatsCompilation[] = stats.toJson({ assets: true, timings: true, outputPath: true, modules: false, chunks: false, errors: false, warnings: false }).children ?? [];

    for (const child of children) {
      const label = COMPILER_LABELS[child.name ?? ''] ?? `Compile ${child.name ?? 'bundle'}`;

      reporter.stepDone(label, child.time ?? 0);
    }

    // Asset names are relative to each child's own output dir (dist/js or dist/auth)
    const distDir = resolve(buildDirectory);
    const assets = children
      .flatMap((child) => {
        const outDir = child.outputPath ?? resolve(buildDirectory, 'js');

        return (child.assets ?? []).map((asset) => ({
          path: resolve(outDir, asset.name),
          size: asset.size,
        }));
      })
      .filter((asset) => !asset.path.endsWith('.map') && !asset.path.endsWith('.LICENSE.txt'));

    const rows = [...assets]
      .sort((a, b) => b.size - a.size)
      .slice(0, ASSET_TABLE_ROWS)
      .map((asset) => ({
        name: `${buildDirectory}/${relative(distDir, asset.path).replaceAll('\\', '/')}`,
        size: asset.size,
        gzipSize: BuildManager.tryGzipSize_(asset.path),
      }));

    const totalBytes = assets.reduce((sum, asset) => sum + asset.size, 0);

    reporter.assetSummary(rows, assets.length, totalBytes);
    reporter.done(Date.now() - startedAt);
  }

  /**
   * Returns the gzip size of an emitted file, or undefined when it cannot be
   * read (the table then simply omits the gzip column for that row).
   */
  private static tryGzipSize_(filePath: string): number | undefined {
    try {
      return gzipSync(readFileSync(filePath)).length;
    } catch {
      return undefined;
    }
  }

  /**
   * Sets up signal handlers for graceful shutdown
   */
  static setupSignalHandlers() {
    const signals = ['SIGINT', 'SIGTERM', 'SIGUSR2'];

    signals.forEach((signal) => {
      process.on(signal, () => {
        logWithStyle(`Received ${signal}. Shutting down gracefully...`, ConsoleStyles.INFO);
        process.exit(0);
      });
    });

    process.on('exit', () => {
      logWithStyle('Exiting build process', ConsoleStyles.DEBUG);
    });
  }
}


// Start the build process
BuildManager.build();
