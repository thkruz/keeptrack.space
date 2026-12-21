import { UrlManager } from '@app/app/input/url-manager';
import { settingsManager } from '@app/settings/settings';
import { resetUrlLocation, setUrlLocation } from '@test/environment/url-location';

/**
 * The migration guide (docs/plugin-api-migration.md) tells plugin authors to switch a built-in plugin off with the
 * `settingsManagerOverride` URL parameter. A browser percent-encodes the JSON's double quotes as %22, and
 * `getParams` treats %22 as a quote delimiter and drops it, so the JSON reached `JSON.parse` without its quotes and
 * boot stopped. The parameter must survive intact.
 */
const OVERRIDE = { plugins: { WatchlistPlugin: { enabled: false } } };

afterEach(() => {
  resetUrlLocation();
});

describe('settingsManagerOverride URL parameter', () => {
  it.each([
    ['encodeURIComponent form', `?settingsManagerOverride=${encodeURIComponent(JSON.stringify(OVERRIDE))}`],
    ['browser-typed form (only the quotes encoded)', `?settingsManagerOverride=${JSON.stringify(OVERRIDE).replace(/"/gu, '%22')}`],
  ])('reaches the settings loader as JSON that parses: %s', (_label, query) => {
    setUrlLocation(query);

    const param = UrlManager.getParams().find((p) => p.startsWith('settingsManagerOverride='))!;
    // This is what Settings.loadOverridesFromUrl_ does with the param.
    const value = decodeURIComponent(param.split('=')[1]);

    expect(JSON.parse(value)).toEqual(OVERRIDE);
  });

  it('still treats %22 as a quote around ordinary values (an & inside quotes stays in the value)', () => {
    setUrlLocation('?search=%22A&B%22&sat=25544');

    expect(UrlManager.getKeyValuePairs()).toMatchObject({ search: 'A&B', sat: '25544' });
  });
});

describe('settingsManagerOverride through the settings loader', () => {
  it('switches the named built-in plugin off', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const settings = settingsManager as any;
    const before = settings.plugins.WatchlistPlugin;

    try {
      settings.plugins.WatchlistPlugin = { enabled: true };
      setUrlLocation(`?settingsManagerOverride=${JSON.stringify(OVERRIDE).replace(/"/gu, '%22')}`);
      settings.loadOverridesFromUrl_();

      expect(settings.plugins.WatchlistPlugin).toEqual({ enabled: false });
    } finally {
      settings.plugins.WatchlistPlugin = before;
    }
  });
});
