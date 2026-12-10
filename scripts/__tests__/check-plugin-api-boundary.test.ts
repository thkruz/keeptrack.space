import { readFileSync } from 'node:fs';
// @ts-expect-error plain .mjs script without type declarations
import { classify, extractImports, loadExceptions } from '../check-plugin-api-boundary.mjs';

const ex = loadExceptions(JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')));
const status = (file: string, spec: string) => classify(file, spec, ex).status;

describe('check-plugin-api-boundary classify', () => {
  const oss = 'src/plugins/foo/foo.ts';

  it('allows the facade, its subpaths and ootk', () => {
    expect(status(oss, '@keeptrack/plugin-api')).toBe('ok');
    expect(status(oss, '@keeptrack/plugin-api/catalog')).toBe('ok');
    expect(status(oss, '@keeptrack/plugin-api/testing')).toBe('ok');
    expect(status(oss, 'ootk')).toBe('ok');
  });

  it('allows relative imports inside the own folder and flags escapes', () => {
    expect(status('src/plugins/foo/a/b.ts', '../c')).toBe('ok');
    expect(status(oss, './sub/x')).toBe('ok');
    expect(classify('src/plugins/foo/a/b.ts', '../../bar/x', ex)).toEqual({ status: 'violation', reason: 'escapes-plugin' });
    expect(status(oss, '../../engine/plugins/base-plugin')).toBe('violation');
  });

  it('resolves @app aliases that point into the own folder', () => {
    expect(status(oss, '@app/plugins/foo/helper')).toBe('ok');
    expect(status(oss, '@app/engine/core/x')).toBe('violation');
  });

  it('applies the reviewed exceptions', () => {
    expect(status(oss, '@public/img/icons/a.png')).toBe('exempt');
    expect(status(oss, '@public/img/a.svg')).toBe('violation');
    expect(status(oss, 'echarts/core')).toBe('exempt');
    expect(status(oss, 'file-saver')).toBe('exempt');
    expect(status(oss, 'i18next')).toBe('violation');
    expect(status('src/plugins/plugins.ts', '@app/engine/x')).toBe('exempt');
    expect(status('src/plugins-pro/docs/best-pass/x.ts', '@app/engine/x')).toBe('exempt');
  });

  it('allows Pro to extend the OSS plugin of the same feature and use Pro shared', () => {
    const pro = 'src/plugins-pro/sat-info-box-doppler/a.ts';

    expect(status(pro, '@app/plugins/sat-info-box/sat-info-box')).toBe('exempt');
    expect(status(pro, '@app/plugins/sensor/x')).toBe('violation');
    expect(status(pro, '@app/plugins-pro/shared/sensor-chip-selector')).toBe('exempt');
    expect(status(oss, '@app/plugins-pro/shared/x')).toBe('violation');
  });

  it('does not treat a shared name prefix as the same feature', () => {
    // breakup-analysis-pro extends breakup-analysis (listed), not breakup; satellite-interceptor is not breakup-*
    expect(status('src/plugins-pro/breakup-analysis-pro/a.ts', '@app/plugins/breakup-analysis/x')).toBe('exempt');
    expect(status('src/plugins-pro/breakup-analysis-pro/a.ts', '@app/plugins/breakup/x')).toBe('violation');
    expect(status('src/plugins-pro/unlisted-pro/a.ts', '@app/plugins/unlisted/x')).toBe('violation');
    expect(status('src/plugins-pro/sat-info-box-sensor/a.ts', '@app/plugins/sat-info-box/x')).toBe('violation');
  });
});

describe('check-plugin-api-boundary extractImports', () => {
  it('finds multi-line, side-effect, export-from and dynamic imports with lines', () => {
    const src = ["import {", '  a,', "  b,", "} from '@app/x';", "import './side';", "export * from '../y';", "const m = await import('z');", "// import 'commented';"].join('\n');

    expect(extractImports(src)).toEqual([
      { spec: '@app/x', line: 4 },
      { spec: './side', line: 5 },
      { spec: '../y', line: 6 },
      { spec: 'z', line: 7 },
    ]);
  });
});
