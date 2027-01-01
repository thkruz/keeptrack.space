import {
  Configuration,
  CopyRspackPlugin,
  DefinePlugin,
  DefinePluginOptions,
  HtmlRspackPlugin,
  LightningCssMinimizerRspackPlugin,
  ProgressPlugin,
  SwcJsMinimizerRspackPlugin,
} from '@rspack/core';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import DotEnv from 'dotenv-webpack';
import { resolveDevApiKey } from './lib/dev-api-key';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildDirectory } from './lib/build-directory';
import { COMPILER_CACHE_DIR } from './lib/cache-pruner';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BuildConfig } from './lib/config-manager';
import { reporter } from './lib/reporter';
import { shouldKeepSourceMaps } from './lib/sourcemap-policy';
import { GAME_EDITION, GAME_MESHES } from './lib/game-files';
import { MARS_MESHES } from './lib/product-scope';
export class WebpackManager {
  static readonly DEFAULT_MODE = 'development';
  static readonly DEFAULT_WATCH = false;
  private static config: BuildConfig;
  private static versionDefine_: DefinePluginOptions;
  private static versionInfo_: { version: string; commit: string };

  private static glbMeshNames_(dirName: string): string[] {
    const directories = [resolve(dirName, '../public/meshes')];

    if (this.config.isPro) {
      directories.push(resolve(dirName, '../src/plugins-pro/public/meshes'));
    }

    return [...new Set(directories.flatMap((directory) => readdirSync(directory, { withFileTypes: true, throwIfNoEntry: false })
      ?.filter((entry) => entry.isFile() && entry.name.endsWith('.glb'))
      .map((entry) => entry.name.slice(0, -4)) ?? []))].sort((a, b) => a.localeCompare(b, 'en'));
  }

  /**
   * Copies the Solar System Pack's textures into the build.
   *
   * Everything else the app loads at runtime lives in `public/` and is served straight from
   * there, but these assets are Pro content and cannot sit in the OSS tree - so the pro build
   * copies them into the same `textures/` path the free build serves from `public/`, which is
   * what lets `CelestialBody` ask for `textures/europa-usgs4k.jpg` without knowing which build it
   * is in.
   *
   * The pack's meshes (Lucy, Parker Solar Probe) moved to the one Pro mesh directory that
   * {@link createProMeshAssetPlugins_} copies - two copy patterns writing the same
   * `meshes/<name>.obj` was a collision waiting to happen.
   *
   * Returns nothing at all for an OSS build, or a build about Earth and the Moon only: no pack, no copy, and the bodies that would have
   * used these assets are not registered either.
   */
  private static createSolarSystemPackAssetPlugins_(dirName: string): CopyRspackPlugin[] {
    if (!this.config.isPro || this.config.productScope === 'earth-moon') {
      return [];
    }

    const packAssets = `${dirName}/../src/plugins-pro/solar-system-pack/assets`;

    if (!existsSync(packAssets)) {
      reporter.log('Solar System Pack assets not found - the pro build will render its bodies untextured.', 'warn');

      return [];
    }

    /*
     * `to` is resolved relative to output.path, which is `<subFolder>/js` - NOT to the repo
     * root. An absolute-looking path here is still treated as relative and silently writes
     * outside the repo, which the build log reports as a successful copy.
     */
    return [
      new CopyRspackPlugin({
        patterns: [{ from: `${packAssets}/textures`, to: '../textures' }],
      }),
    ];
  }

  /**
   * Copies the Pro satellite mesh packs into the build.
   *
   * The Pro assets stay in the private pack. The mesh manager loads GLB and OBJ/MTL
   * from the same flat `meshes/` path as the base assets.
   * `src/plugins-pro/public/meshes` is the canonical home; `scripts/mesh-gen` writes
   * the OBJ/MTL source for every model tagged `tier: 'pro'` there.
   *
   * An OSS build copies nothing, and the pack that would route to these models is not
   * registered either (see `mesh-packs.ts`), so those spacecraft keep their generic meshes
   * rather than 404ing.
   */
  private static createProMeshAssetPlugins_(dirName: string): CopyRspackPlugin[] {
    if (!this.config.isPro) {
      return [];
    }

    const proMeshes = `${dirName}/../src/plugins-pro/public/meshes`;

    if (!existsSync(proMeshes)) {
      reporter.log('Pro mesh pack not found - named hero spacecraft will fall back to generic models.', 'warn');

      return [];
    }

    // `to` is resolved relative to output.path (`<subFolder>/js`) - see the note above.
    return [
      new CopyRspackPlugin({
        patterns: [{ from: proMeshes, to: '../meshes', globOptions: { ignore: [...(this.isGameBuild_() ? [] : [GAME_MESHES]), ...(this.config.productScope === 'earth-moon' ? [MARS_MESHES] : [])] } }],
      }),
    ];
  }

  /** Copies the Pro pack's own textures into the build, beside the base textures. */
  private static createProTextureAssetPlugins_(dirName: string): CopyRspackPlugin[] {
    const textures = `${dirName}/../src/plugins-pro/public/textures`;

    // `to` is resolved relative to output.path (`<subFolder>/js`) - see the note above.
    return this.config.isPro && existsSync(textures) ? [new CopyRspackPlugin({ patterns: [{ from: textures, to: '../textures' }] })] : [];
  }

  private static isGameBuild_(): boolean {
    return this.config.edition === GAME_EDITION;
  }

  /** The Craftworks editor is a page of its own, built in its own repo and kept in the Pro pack. Only the game has it. */
  private static createCraftworksPlugins_(dirName: string): CopyRspackPlugin[] {
    const page = `${dirName}/../src/plugins-pro/public/craftworks`;

    // `to` is resolved relative to output.path (`<subFolder>/js`) - see the note above.
    return this.config.isPro && this.isGameBuild_() && existsSync(page) ? [new CopyRspackPlugin({ patterns: [{ from: page, to: '../craftworks' }] })] : [];
  }

  static createConfig(config: BuildConfig, isWatch: boolean = false): Configuration[] {
    this.config = config;
    const fileName = fileURLToPath(import.meta.url);
    const dirName = dirname(fileName);
    const appVersion = JSON.parse(readFileSync(resolve(dirName, '../package.json'), 'utf-8')).version;

    const commitHash = execSync('git rev-parse --short HEAD').toString().trim();

    this.versionInfo_ = { version: appVersion, commit: commitHash };
    this.versionDefine_ = new DefinePlugin({
      __VERSION__: JSON.stringify(appVersion),
      __VERSION_DATE__: JSON.stringify(new Date().toISOString()),
      __COMMIT_HASH__: JSON.stringify(commitHash),
      __IS_PRO__: JSON.stringify(this.config.isPro),
      __GLB_MESH_NAMES__: JSON.stringify(this.glbMeshNames_(dirName)),
      __EDITION__: JSON.stringify(this.config.edition),
      __PRODUCT_SCOPE__: JSON.stringify(this.config.productScope),
      __PROPAGATOR_BACKEND__: JSON.stringify(this.config.propagatorBackend),
      __DEV_API_KEY__: JSON.stringify(resolveDevApiKey(config.mode ?? 'development', isWatch || config.isWatch, `./${config.envFilePath}`)),
      __TURNSTILE_SITE_KEY__: JSON.stringify(config.PUBLIC_TURNSTILE_SITE_KEY ?? ''),
    });
    const webpackConfig = [] as Configuration[];
    let baseConfig = this.createBaseConfig_(dirName);
    const mode: 'development' | 'production' | 'none' = config.mode ?? 'development';

    switch (mode) {
      case 'development':
      case 'production':
      default:
        baseConfig = this.createNonEmbedConfig_(baseConfig, mode);
    }

    if (isWatch) {
      baseConfig.watch = true;
      baseConfig.watchOptions = {
        aggregateTimeout: 300,
        poll: 1000,
        // ignore node_modules and test
        ignored: /node_modules|test/u,
      };
    }

    // Add source map if in these modes
    if (mode === 'development') {
      baseConfig = {
        ...baseConfig,
        ...{
          devtool: 'source-map',
          // devtool: 'eval-source-map',
          optimization: {
            minimize: false,
          },
        },
      };
    }

    // Minimize if in these modes
    if (mode === 'production') {
      baseConfig = {
        ...baseConfig,
        ...{
          // Maps hold the original sources. Emit them only on request; build-manager then moves them out of dist.
          devtool: shouldKeepSourceMaps() ? 'hidden-source-map' : false,
          optimization: {
            minimizer: [
              new SwcJsMinimizerRspackPlugin({
                minimizerOptions: {
                  compress: {
                    keep_classnames: true,
                  },
                  mangle: {
                    keep_classnames: true,
                  },
                },
              }),
              new LightningCssMinimizerRspackPlugin({
                // CSS minimizer configuration
              }),
            ],
          },
        },
      };
    }

    // Coverage build: keep production behavior (pro profile, all plugins) but emit
    // readable, source-mapped output so Playwright V8 coverage maps back to TS source.
    // Inline maps travel with the script in the coverage data, avoiding any .map fetch.
    if (process.env.COVERAGE === '1') {
      baseConfig.devtool = 'inline-source-map';
      baseConfig.optimization = { ...baseConfig.optimization, minimize: false };
    }

    // split entry points of main and webworkers
    const mainConfig = this.createMainConfig_(baseConfig, dirName, buildDirectory);
    const webWorkerConfig = this.createWorkerConfig_(baseConfig, dirName, buildDirectory, '');

    webpackConfig.push(mainConfig);
    webpackConfig.push(webWorkerConfig);

    if (this.config.isPro) {
      const authConfig = this.createAuthConfig_(baseConfig, dirName, buildDirectory, 'auth/');

      webpackConfig.push(authConfig);
    }

    // Modify the resolve configuration to handle web worker imports
    baseConfig.resolve!.fallback = {
      ...baseConfig.resolve!.fallback,
      worker: false,
    };

    return webpackConfig;
  }

  /**
   * Returns the base configuration for webpack.
   */
  private static createBaseConfig_(dirName: string): Configuration {
    return {
      resolve: {
        extensions: ['.ts', '.js'],
        alias: {
          '@app': `${dirName}/../src`,
          '@engine': `${dirName}/../src/engine`,
          '@ootk': `${dirName}/../src/engine/ootk`,
          '@plugins-pro': `${dirName}/../src/plugins-pro`,
          '@plugins-external': `${dirName}/../src/plugins-external`,
          // Specific aliases must come before @public so they match first
          '@public/img/logo.png': `${dirName}/../${this.config.textLogoPath}`,
          '@public/img/logo-primary.png': `${dirName}/../${this.config.primaryLogoPath}`,
          '@public/img/logo-secondary.png': `${dirName}/../${this.config.secondaryLogoPath}`,
          '@public': `${dirName}/../public`,
          // Specific aliases must come before @css so they match first
          '@css/style.css': `${dirName}/../${this.config.styleCssPath}`,
          '@css/loading-screen.css': `${dirName}/../${this.config.loadingScreenCssPath}`,
          '@css': `${dirName}/../public/css`,
          '@wallpapers': `${dirName}/../${this.config.wallpapersPath}`,
          // Public plugin facade (docs/plugin-api.md). Exact match only: the
          // `/testing` kit is test-only and must never resolve in a bundle.
          '@keeptrack/plugin-api/analysis$': `${dirName}/../src/plugin-api/analysis.ts`,
          '@keeptrack/plugin-api/catalog$': `${dirName}/../src/plugin-api/catalog.ts`,
          '@keeptrack/plugin-api/internal$': `${dirName}/../src/plugin-api/internal.ts`,
          '@keeptrack/plugin-api/rendering$': `${dirName}/../src/plugin-api/rendering.ts`,
          '@keeptrack/plugin-api/storage$': `${dirName}/../src/plugin-api/storage.ts`,
          '@keeptrack/plugin-api/three$': `${dirName}/../src/plugin-api/three.ts`,
          '@keeptrack/plugin-api/three-fx$': `${dirName}/../src/plugin-api/three-fx.ts`,
          '@keeptrack/plugin-api/worker$': `${dirName}/../src/plugin-api/worker.ts`,
          '@keeptrack/plugin-api$': `${dirName}/../src/plugin-api/index.ts`,
          // Bare `ootk` (used by external plugins) resolves to the in-tree
          // submodule so the bundle carries one ootk instance.
          ootk$: `${dirName}/../src/engine/ootk/src/main.ts`,
          // The package's own bundle is a development build that wraps every module in `eval`, which the
          // Content-Security-Policy blocks (Pro issue #589). Build it from its source instead.
          'webgl-obj-loader$': `${dirName}/../node_modules/webgl-obj-loader/src/index.ts`,
          '@klgs/passes': `${dirName}/../vendor/klgs/packages/passes/src`,
        },
      },
      module: {
        rules: [
          ...(this.isGameBuild_() ? [] : [{ test: /src[\\/](?:engine[\\/]locales[\\/]keys\.ts|locales[\\/][^\\/]+\.json)$/u, enforce: 'pre' as const, use: [`${dirName}/lib/drop-game-text-loader.mjs`] }]),
          {
            // The worker subpath is a pure re-export barrel (pinned by src/plugin-api/__tests__/worker-subpath.test.ts):
            // marking it side-effect free lets a worker that imports one helper skip the modules behind the others.
            test: /src[\\/]plugin-api[\\/]worker\.ts$/u,
            sideEffects: false,
          },
          {
            test: /\.(?:png|svg|jpg|jpeg|gif)$/iu,
            include: [/src/u, /public/u, /configs/u],
            type: 'asset/resource',
            generator: {
              filename: '../img/[name][ext]',
            },
          },
          {
            test: /\.(?:mp3|wav|flac|m4a)$/iu,
            include: [/src/u, /public/u],
            type: 'asset/resource',
            generator: {
              filename: '../audio/[name][ext]',
            },
          },
          {
            test: /\.(?:woff2|woff|ttf|eot)$/iu,
            include: [/src/u, /public/u],
            type: 'asset/resource',
            generator: {
              filename: '../fonts/[name][ext]',
            },
          },
          {
            // Bundle plain-text data files inline as strings (e.g. McCants vmag database)
            test: /\.txt$/u,
            include: [/src/u],
            type: 'asset/source',
          },
          {
            test: /\.css$/iu,
            include: [/node_modules/u, /src/u, /public/u, /configs/u],
            use: ['style-loader', 'css-loader'],
            generator: {
              filename: './css/[name][ext]',
            },
          },
          {
            test: /\.worker\.(?:js|ts)$/iu,
            use: {
              loader: 'worker-loader',
            },
          },
          {
            // Rust/SWC transpile (no type-check — `pnpm run typecheck` (tsgo) owns
            // types). Replaces ts-loader (JS tsc, transpileOnly:false), which
            // re-type-checked the whole program on every build child.
            test: /\.tsx?$/u,
            loader: 'builtin:swc-loader',
            exclude: [/node_modules[\\/](?!.*webgl-obj-loader[\\/]src[\\/])/u, /\test/u, /\dist/u, /\coverage/u, /\.test\.tsx?$/u, /\src\/admin/u],
            options: {
              jsc: {
                parser: {
                  syntax: 'typescript',
                  tsx: true,
                },
                target: 'es2022',
              },
            },
          },
          {
            // Its index re-exports types, which are gone once the files are transpiled one by one.
            test: /webgl-obj-loader[\\/]src[\\/]/u,
            parser: { reexportExportsPresence: false },
          },
          {
            // JS is transpiled by rspack's builtin SWC (no babel-loader). This
            // rule only relaxes fully-specified ESM resolution so extensionless
            // imports inside some dependencies keep resolving.
            test: /\.m?js$/u,
            include: [/src/u, /node_modules/u],
            resolve: {
              fullySpecified: false,
            },
          },
          {
            // Only consume upstream source maps from our own code — not the
            // thousands of files in node_modules (expensive and noisy).
            test: /\.m?js$/u,
            enforce: 'pre',
            include: [/src/u],
            use: ['source-map-loader'],
          },
        ],
      },
      ignoreWarnings: [/asset size limit/u, /combined asset size exceeds the recommended limit/u],
      stats: 'errors-warnings',
      plugins: [],
    };
  }

  /**
   * Returns a modified webpack configuration object for non-embed mode.
   */
  private static createNonEmbedConfig_(baseConfig: Configuration, mode: 'none' | 'development' | 'production'): Configuration {
    baseConfig.mode = mode;
    baseConfig.experiments = {
      topLevelAwait: true,
    };

    // Persistent filesystem cache: compiled modules are cached across builds, so
    // local iterative (re)builds are near-instant. A cold CI build simply writes
    // a fresh cache (no benefit, negligible cost). Invalidated when the build
    // config or the dependency manifest changes.
    const buildRoot = dirname(fileURLToPath(import.meta.url));

    // Skip the cache in CI: a cold runner would write ~300 MB it never reuses.
    baseConfig.cache = process.env.CI
      ? false
      : {
        type: 'persistent',
        // `version` namespaces the cache by mode and build config, so a dev build and a prod
        // build never share minified modules, and a profile that aliases a different asset
        // (configs/<profile>/logo.png) never reuses another profile's resolved module.
        version: `${mode}-${createHash('sha256').update(JSON.stringify(this.config)).digest('hex').slice(0, 16)}`,
        buildDependencies: [resolve(buildRoot, 'webpack-manager.ts'), resolve(buildRoot, 'lib/drop-game-text-loader.mjs'), resolve(buildRoot, '../package.json')],
        storage: {
          type: 'filesystem',
          directory: COMPILER_CACHE_DIR,
        },
      };
    baseConfig.module!.rules!.push({
      test: /\.(?:woff|woff2|eot|ttf|otf)$/iu,
      include: [/src/u],
      type: 'asset/resource',
    });

    return baseConfig;
  }

  /**
   * Returns the main configuration object for webpack.
   */
  /**
   * Writes `version.json` ({ version, commit }) next to index.html. The release check
   * (`build/release-prep.ts --check --live-url`) reads it from the live site to make sure a merge ships a new version.
   */
  private static createVersionFilePlugin_(distDir: string) {
    const info = this.versionInfo_;

    return {
      apply(compiler: { hooks: { afterEmit: { tap: (name: string, fn: () => void) => void } } }) {
        compiler.hooks.afterEmit.tap('VersionFilePlugin', () => {
          writeFileSync(`${distDir}/version.json`, `${JSON.stringify(info)}\n`);
        });
      },
    };
  }

  private static createMainConfig_(baseConfig: Configuration, dirName: string, subFolder: string, pubPath = '') {
    return <Configuration>({
      ...baseConfig,
      ...{
        name: 'MainFiles',
        entry: {
          main: ['./src/engine/keeptrack-ootk.ts', './src/main.ts'],
        },
        output: {
          // Add hash to the end of the file name if not embeded
          filename: '[name].[contenthash].js',
          path: `${dirName}/../${subFolder}/js`,
          publicPath: `./${pubPath}js/`,
        },
        plugins: [
          this.versionDefine_,
          this.createVersionFilePlugin_(`${dirName}/../${subFolder}`),
          ...this.createSolarSystemPackAssetPlugins_(dirName),
          ...this.createProMeshAssetPlugins_(dirName),
          ...this.createProTextureAssetPlugins_(dirName),
          ...this.createCraftworksPlugins_(dirName),
          new HtmlRspackPlugin({
            filename: '../index.html',
            template: './public/index.html',
          }),
          new DotEnv({
            systemvars: true,
            path: `./${this.config.envFilePath}`,
            allowEmptyValues: true,
          }),
          new ProgressPlugin(reporter.createCompileProgressHandler('main')),
        ],
      },
    });
  }

  /**
   * Returns the auth configuration object for webpack.
   */
  private static createAuthConfig_(baseConfig: Configuration, dirName: string, subFolder: string, pubPath = '') {
    return <Configuration>({
      ...baseConfig,
      ...{
        name: 'AuthFiles',
        entry: {
          'popup-callback': ['./src/plugins-pro/user-account/popup-callback.ts'],
        },
        output: {
          // Add hash to the end of the file name if not embeded
          filename: '[name].[contenthash].js',
          path: `${dirName}/../${subFolder}/auth`,
          publicPath: `../${pubPath}`,
        },
        plugins: [
          this.versionDefine_,
          new HtmlRspackPlugin({
            filename: '../auth/callback.html',
            template: './src/plugins-pro/user-account/callback.html',
          }),
          new DotEnv({
            systemvars: true,
            path: `./${this.config.envFilePath}`,
            allowEmptyValues: true,
          }),
          new ProgressPlugin(reporter.createCompileProgressHandler('auth')),
        ],
      },
    });
  }

  /**
   * Returns the WebWorker configuration object.
   */
  private static createWorkerConfig_(baseConfig: Configuration, dirName: string, subFolder: string, pubPath: string) {
    const entry: Record<string, string[]> = {
      positionCruncher: ['./src/webworker/positionCruncher.ts'],
      orbitCruncher: ['./src/webworker/orbitCruncher.ts'],
      colorCruncher: ['./src/webworker/colorCruncher.ts'],
      debrisScreeningWorker: ['./src/webworker/debrisScreeningWorker.ts'],
      fovPredictionWorker: ['./src/webworker/fovPredictionWorker.ts'],
      bestPassWorker: ['./src/webworker/bestPassWorker.ts'],
      closeObjectsWorker: ['./src/webworker/closeObjectsWorker.ts'],
      proximityOpsWorker: ['./src/plugins/proximity-ops/proximityOpsWorker.ts'],
      glbDecodeWorker: ['./src/webworker/glbDecodeWorker.ts'],
      time2lonWorker: ['./src/plugins/plot-analysis/time2lonWorker.ts'],
      azRangeHeatmapWorker: ['./src/webworker/azRangeHeatmapWorker.ts'],
    };

    // Pro-only workers: their source lives in the plugins-pro submodule, so they are
    // only built (and only present) for pro profiles - never bundled into OSS.
    if (this.config.isPro) {
      entry.tipAndCueWorker = ['./src/plugins-pro/tip-and-cue/tipAndCueWorker.ts'];
      entry.moonGroundWorker = ['./src/plugins-pro/moon-ground/ground-worker.ts'];
      entry.eclipseWorker = ['./src/plugins-pro/eclipse-solar-analysis/eclipseWorker.ts'];
      entry.coverageWorker = ['./src/plugins-pro/coverage-analysis/coverageWorker.ts'];
      entry.tocaPocaWorker = ['./src/plugins-pro/toca-poca-plugin/tocaPocaWorker.ts'];
      entry.overflightWorker = ['./src/plugins-pro/overflight/overflightWorker.ts'];
      entry.imagingWorker = ['./src/plugins-pro/imaging-opportunities/imagingWorker.ts'];
      entry.neighborhoodHistoryWorker = ['./src/plugins-pro/neighborhood-history/neighborhoodHistoryWorker.ts'];
      entry.interceptorWorker = ['./src/plugins-pro/satellite-interceptor/interceptorWorker.ts'];
      entry.transitFinderWorker = ['./src/plugins-pro/transit-finder/transitFinderWorker.ts'];
      entry.siteAccessWorker = ['./src/plugins-pro/site-access-search/siteAccessWorker.ts'];
      entry.observabilityWorker = ['./src/plugins-pro/observability-planner/observabilityWorker.ts'];
      entry.lightCurveWorker = ['./src/plugins-pro/light-curve/lightCurveWorker.ts'];
    }

    // Workers have independent module state. Preload the mode only where the Tle
    // constructor is bundled, so lightweight workers can still tree-shake it.
    for (const worker of ['debrisScreeningWorker', 'closeObjectsWorker', 'proximityOpsWorker', 'coverageWorker', 'tocaPocaWorker', 'interceptorWorker']) {
      entry[worker]?.unshift('./src/engine/keeptrack-ootk.ts');
    }

    return ({
      ...baseConfig,
      ...{
        name: 'WebWorkers',
        entry,
        output: {
          filename: '[name].js',
          path: `${dirName}/../${subFolder}/js`,
          publicPath: `./${pubPath}js/`,
        },
        plugins: [
          new ProgressPlugin(reporter.createCompileProgressHandler('workers')),
        ],
      },
    });
  }
}
