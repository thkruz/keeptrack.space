import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findDeclaredTypes, findMember, isDeprecated, publicProgram } from '../lib/api-surface';
import { REPO_ROOT } from '../lib/paths';

// The first call builds the TypeScript program, which is slow when the whole suite runs in parallel.
beforeAll(() => {
  publicProgram();
}, 120_000);

/**
 * v14 removed some APIs and kept thirteen deprecated ones (docs/plugin-api-migration.md, "Removed APIs" and
 * "Still present in v14"). The removed ones are read from the guide's table, so a row cannot be added
 * without a symbol check; the kept ones are listed here against their declarations.
 */
const guide = readFileSync(resolve(REPO_ROOT, 'docs', 'plugin-api-migration.md'), 'utf8');
const section = (heading: string): string => {
  const start = guide.indexOf(`\n${heading}\n`);
  const next = guide.indexOf('\n#', start + heading.length + 2);

  return guide.slice(start, next === -1 ? undefined : next);
};

/** The names the docs use that are values or instances of a differently named type. */
const TYPE_OF: Record<string, string> = { keepTrackApi: 'KeepTrackApi', settingsManager: 'SettingsManager' };
/** Removed with the whole class, so there is no container left to look in. */
const CONTAINER_GONE = new Set(['StringPad']);

interface RemovedRef {
  container: string;
  member: string;
  doc: string;
}

/** `Container.member` references in the first column of the "Removed APIs" table; bare names inherit the previous container. */
const removedRefs = (): RemovedRef[] => {
  const refs: RemovedRef[] = [];

  for (const row of section('## Removed APIs').split('\n').filter((l) => l.startsWith('| `'))) {
    const firstColumn = row.split('|')[1];
    let container = '';

    for (const [, token] of firstColumn.matchAll(/`([^`]+)`/gu)) {
      const path = token.replace(/\(.*$/u, '').split('.');

      if (path.length >= 2) {
        // keepTrackApi.analytics.track -> the removed member is `analytics`
        container = TYPE_OF[path[0]] ?? path[0];
        refs.push({ container, member: path[1], doc: token });
      } else {
        refs.push({ container, member: path[0], doc: token });
      }
    }
  }

  return refs;
};

describe('removed APIs (migration guide table)', () => {
  const refs = removedRefs();

  it('reads every row of the table', () => {
    expect(refs.length).toBe(18);
    expect(new Set(refs.map((r) => r.container))).toEqual(new Set(['KeepTrackApi', 'KeepTrackPlugin', 'TopMenuPlugin', 'SettingsManager', 'WebGLRenderer', 'BufferGeometry', 'SatMath', 'StringPad', 'CatalogManager']));
  });

  it.each(removedRefs().map((r) => [r.doc, r] as const))('%s is gone', (_doc, ref) => {
    const containers = findDeclaredTypes(ref.container);

    if (CONTAINER_GONE.has(ref.container)) {
      expect(containers, `${ref.container} should be removed`).toEqual([]);

      return;
    }

    expect(containers.length, `${ref.container} not found: the test cannot look for ${ref.member}`).toBeGreaterThan(0);
    for (const container of containers) {
      expect(findMember(container, ref.member), `${ref.container}.${ref.member} is documented as removed`).toBeUndefined();
    }
  });
});

describe('kept deprecated APIs (planned for removal in v15)', () => {
  /** [container, member, only the first member of a shared JSDoc block carries the tag] */
  const KEPT: Array<[string, string, boolean?]> = [
    ['ReportData', 'body'],
    ['ReportData', 'columns'],
    ['ReportData', 'isHeaders'],
    ['UiSettings', 'isSatLabelModeOn'],
    ['GraphicsSettings', 'earthPoliticalTextureQuality'],
    ['GraphicsSettings', 'hqOceanGlint'],
    ['GraphicsSettings', 'isThreeEnabled'],
    ['SensorMath', 'getTearData'],
    ['SensorMath', 'getTearr'],
    ['SatMath', 'getAngleBetweenSatellitesAndSun'],
    ['DetailedSensor', 'checkFovBoundsLegacy_'],
    ['SerializedBreakup', 'incVariation'],
    ['SerializedBreakup', 'rascVariation', true],
    ['SerializedBreakup', 'meanmoVariation', true],
    ['PersistenceManager', 'storage'],
    ['PersistenceManager', 'validateStorage'],
  ];

  it.each(KEPT)('%s.%s still exists and is tagged @deprecated', (containerName, member, sharedTag) => {
    const containers = findDeclaredTypes(containerName);

    expect(containers.length, `${containerName} not found`).toBeGreaterThan(0);

    const symbol = containers.map((c) => findMember(c, member)).find(Boolean);

    expect(symbol, `${containerName}.${member} was removed; v14 keeps it until v15`).toBeDefined();
    if (!sharedTag) {
      expect(isDeprecated(symbol!), `${containerName}.${member} lost its @deprecated tag`).toBe(true);
    }
  });

  it('keeps sensorGroups (catalog subpath) tagged @deprecated', async () => {
    const { publicProgram } = await import('../lib/api-surface');
    const { program, checker } = publicProgram();
    const file = program.getSourceFile(resolve(REPO_ROOT, 'src', 'app', 'data', 'catalogs', 'sensor-groups.ts'))!;
    const symbol = checker.getSymbolAtLocation(file)!.exports!.get('sensorGroups' as never)!;

    expect(symbol, 'sensorGroups was removed; v14 keeps it until v15').toBeDefined();
    expect(isDeprecated(symbol)).toBe(true);
  });

  it('has exactly fifteen @deprecated tags in the app sources, and the guide names each one', async () => {
    const { ownSourceFiles } = await import('../lib/api-surface');
    const tags = ownSourceFiles()
      .filter((f) => !/[\\/](?:plugins-pro|__tests__)[\\/]|\.test\.ts$/u.test(f.fileName))
      .flatMap((f) => [...f.getFullText().matchAll(/@deprecated/gu)].map(() => f.fileName));

    expect(tags.length, 'a new @deprecated tag needs an entry in the migration guide and in KEPT above').toBe(15);

    const kept = section('### Still present in v14, planned for removal in v15');

    for (const [, member] of KEPT) {
      expect(kept, `the guide does not name ${member}`).toContain(member);
    }
    expect(kept).toContain('sensorGroups');
    expect(kept).toMatch(/Fifteen deprecated APIs/u);
  });
});
