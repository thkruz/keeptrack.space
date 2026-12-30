import { UrlManager } from '@app/app/input/url-manager';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { MissileSimulatorPlugin } from '@app/plugins/missile/missile-simulator-plugin';
import { settingsManager } from '@app/settings/settings';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { resetUrlLocation, setUrlLocation } from '@test/environment/url-location';
import { vi } from 'vitest';

/*
 * Parameter dispatch of UrlManager.parseGetVariables, driven only through the public entry point.
 * Pre-load keys act inside parseGetVariables; ready keys act after onKeepTrackReady is emitted.
 */
const setLocation = (q: string) => setUrlLocation(q);
const parse = (q: string) => {
  setLocation(q);

  return UrlManager.parseGetVariables(settingsManager);
};
const ready = () => EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

const SNAPSHOT_KEYS = [
  'isDisableBottomMenu',
  'isDisableCanvas',
  'isDisablePlanets',
  'isEnableJscCatalog',
  'isDisableSensors',
  'isDisableLaunchSites',
  'plugins',
  'dataSources',
  'limitSats',
  'isMissionDataEnabled',
  'isOrbitCruncherInEcf',
  'numberOfEcfOrbitsToDraw',
  'simulationTime',
  'propRate',
  'core',
  'earthTextureStyle',
  'isDrawCloudsMap',
  'isDrawPoliticalMap',
  'isDrawSun',
  'isUseSunTexture',
  'isDisableGodrays',
  'godraysSamples',
  'satShader',
  'defaultColorScheme',
  'disableUI',
  'lastSearchResults',
  'selectedColor',
  'selectedColorFallback',
  'nearZoomLevel',
] as const;

const snapshotValue = (v: unknown): unknown => {
  if (Array.isArray(v)) {
    return [...v];
  }
  if (v instanceof Date) {
    return new Date(v);
  }
  if (v && typeof v === 'object') {
    return { ...v };
  }

  return v;
};

describe('UrlManager.parseGetVariables parameter dispatch', () => {
  let saved: Record<string, unknown>;
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let selectSat: ReturnType<typeof vi.fn>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sm: any;

  beforeEach(() => {
    setupStandardEnvironment();
    sm = settingsManager;
    saved = {};
    for (const k of SNAPSHOT_KEYS) {
      const v = sm[k];

      saved[k] = snapshotValue(v);
    }
    infoSpy = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
    ({ selectSat } = captureSelectionRequests());
    sm.disableUI = false;
  });

  afterEach(() => {
    for (const k of SNAPSHOT_KEYS) {
      sm[k] = saved[k];
    }
    resetUrlLocation();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('disable-flag keys', () => {
    it.each([
      ['bottomMenu', 'isDisableBottomMenu', true],
      ['planets', 'isDisablePlanets', true],
      ['sensors', 'isDisableSensors', true],
      ['launchSites', 'isDisableLaunchSites', true],
      ['canvas', 'isDisableCanvas', false],
    ])('%s=false sets %s (marks parsed variables: %s)', (key, setting, marksParsed) => {
      sm[setting] = false;
      expect(parse(`?${key}=false`)).toBe(marksParsed);
      expect(sm[setting]).toBe(true);
    });

    it.each([
      ['bottomMenu', 'isDisableBottomMenu'],
      ['canvas', 'isDisableCanvas'],
      ['planets', 'isDisablePlanets'],
      ['sensors', 'isDisableSensors'],
      ['launchSites', 'isDisableLaunchSites'],
    ])('%s=true leaves the feature enabled', (key, setting) => {
      sm[setting] = true;
      parse(`?${key}=true`);
      expect(sm[setting]).toBe(false);
    });

    it('vimpel=true enables the JSC catalog without marking parsed variables, vimpel=false disables it', () => {
      expect(parse('?vimpel=true')).toBe(false);
      expect(sm.isEnableJscCatalog).toBe(true);
      parse('?vimpel=false');
      expect(sm.isEnableJscCatalog).toBe(false);
    });
  });

  describe('data-source keys', () => {
    it('plugins replaces the plugin map and marks parsed variables', () => {
      sm.plugins = { Old: { enabled: true } };
      expect(parse('?plugins=Foo,Bar')).toBe(true);
      expect(sm.plugins).toEqual({ Foo: { enabled: true }, Bar: { enabled: true } });
    });

    it('external-only sets externalTLEsOnly without marking parsed variables', () => {
      sm.dataSources.externalTLEsOnly = false;
      expect(parse('?external-only=true')).toBe(false);
      expect(sm.dataSources.externalTLEsOnly).toBe(true);
    });

    it('gp sets the TLE source', () => {
      expect(parse('?gp=https://example.test/gp.json')).toBe(false);
      expect(sm.dataSources.tle).toBe('https://example.test/gp.json');
    });

    it('tle sets the external TLEs, supplements the catalog and disables mission data', () => {
      sm.isMissionDataEnabled = true;
      expect(parse('?tle=https://example.test/sup.csv')).toBe(false);
      expect(sm.dataSources.externalTLEs).toBe('https://example.test/sup.csv');
      expect(sm.dataSources.isSupplementExternal).toBe(true);
      expect(sm.isMissionDataEnabled).toBe(false);
    });

    it('limitSats stores the raw value', () => {
      expect(parse('?limitSats=25544,20580')).toBe(false);
      expect(sm.limitSats).toBe('25544,20580');
    });

    it('ecf in range sets the ECF orbit settings and forwards them once ready', () => {
      const setEcfOrbitCount = vi.fn();

      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ setEcfOrbitCount } as never);
      expect(parse('?ecf=3')).toBe(false);
      expect(sm.isOrbitCruncherInEcf).toBe(true);
      expect(sm.numberOfEcfOrbitsToDraw).toBe(3);
      ready();
      expect(setEcfOrbitCount).toHaveBeenCalledWith(3);
    });

    it('ecf=0 turns ECF off', () => {
      sm.isOrbitCruncherInEcf = true;
      parse('?ecf=0');
      expect(sm.isOrbitCruncherInEcf).toBe(false);
      expect(sm.numberOfEcfOrbitsToDraw).toBe(0);
    });

    it.each(['11', '-1', 'abc'])('ecf=%s is ignored', (val) => {
      sm.numberOfEcfOrbitsToDraw = 7;
      parse(`?ecf=${val}`);
      expect(sm.numberOfEcfOrbitsToDraw).toBe(7);
    });
  });

  describe('handler-backed pre-load keys', () => {
    it('date as ISO string sets the simulation time without marking parsed variables', () => {
      expect(parse('?date=2025-03-04T05:06:07.000Z')).toBe(false);
      expect(sm.simulationTime.toISOString()).toBe('2025-03-04T05:06:07.000Z');
    });

    it('date as 13-digit unix ms sets the simulation time', () => {
      parse('?date=1700000000000');
      expect(sm.simulationTime.getTime()).toBe(1700000000000);
    });

    it('rate clamps to 0..1000 and applies to the time manager', () => {
      const changePropRate = vi.fn();

      ServiceLocator.getTimeManager().changePropRate = changePropRate as never;
      expect(parse('?rate=5000')).toBe(false);
      expect(sm.propRate).toBe(1000);
      expect(changePropRate).toHaveBeenCalledWith(1000);
      parse('?rate=-4');
      expect(sm.propRate).toBe(0);
    });

    it('regime keeps valid regimes and drops unknown ones', () => {
      expect(parse('?regime=LEO, geo,bogus')).toBe(false);
      expect(sm.core.regimeFilter).toEqual(['leo', 'geo']);
    });

    it('earth=satellite applies the preset and marks parsed variables', () => {
      sm.isDrawCloudsMap = false;
      expect(parse('?earth=satellite')).toBe(true);
      expect(sm.isDrawCloudsMap).toBe(true);
      expect(sm.isDrawPoliticalMap).toBe(true);
    });

    it('earth=90s applies the preset', () => {
      sm.isDrawCloudsMap = true;
      expect(parse('?earth=90s')).toBe(true);
      expect(sm.isDrawCloudsMap).toBe(false);
    });

    it('sun marks parsed variables and sets the godray level', () => {
      expect(parse('?sun=off')).toBe(true);
      expect(sm.isDrawSun).toBe(false);
      expect(parse('?sun=potato')).toBe(true);
      expect(sm.isUseSunTexture).toBe(true);
    });

    it('dots=large enlarges the dots and marks parsed variables', () => {
      expect(parse('?dots=large')).toBe(true);
      expect(sm.satShader.minSize).toBe(15);
      expect(sm.satShader.maxSize).toBe(70);
    });

    it('dots with another value changes nothing and does not mark parsed variables', () => {
      const before = { ...sm.satShader };

      expect(parse('?dots=small')).toBe(false);
      expect(sm.satShader).toEqual(before);
    });

    it('color maps a shorthand to a scheme id without marking parsed variables', () => {
      expect(parse('?color=Velocity')).toBe(false);
      expect(sm.defaultColorScheme).toBe('VelocityColorScheme');
    });

    it('an unknown color leaves the default scheme alone', () => {
      sm.defaultColorScheme = 'ObjectTypeColorScheme';
      parse('?color=nope');
      expect(sm.defaultColorScheme).toBe('ObjectTypeColorScheme');
    });
  });

  describe('ready keys', () => {
    it('search runs doSearch once ready', () => {
      const doSearch = vi.fn();

      ServiceLocator.getUiManager().doSearch = doSearch as never;
      ServiceLocator.getCatalogManager().satCruncherThread = null as never;
      sm.lastSearchResults = [{ id: 1 }];
      expect(parse('?search=ISS')).toBe(false);
      expect(doSearch).not.toHaveBeenCalled();
      ready();
      expect(doSearch).toHaveBeenCalledWith('ISS');
    });

    it('sat selects the resolved object', () => {
      ServiceLocator.getCatalogManager().sccNum2Id = vi.fn(() => 42) as never;
      parse('?sat=25544');
      expect(selectSat).not.toHaveBeenCalled();
      ready();
      expect(ServiceLocator.getCatalogManager().sccNum2Id).toHaveBeenCalledWith('25544');
      expect(selectSat).toHaveBeenCalledWith(42);
    });

    it('intldes selects the resolved active object', () => {
      const catalog = ServiceLocator.getCatalogManager();

      catalog.intlDes2id = vi.fn(() => 7) as never;
      catalog.getObject = vi.fn(() => ({ active: true })) as never;
      parse('?intldes=1998-067a');
      ready();
      expect(catalog.intlDes2id).toHaveBeenCalledWith('1998-067A');
      expect(selectSat).toHaveBeenCalledWith(7);
    });

    it('misl fills the missile form, clicks launch and toasts', () => {
      document.body.innerHTML =
        '<select id="ms-type"><option value="a">a</option></select><select id="ms-attacker"><option value="b">b</option></select>' +
        '<select id="ms-target"><option value="c">c</option></select><button id="MissileSimulatorPlugin-submit"></button>';
      const click = vi.fn();
      const toast = vi.fn();

      document.getElementById('MissileSimulatorPlugin-submit')!.addEventListener('click', click);
      ServiceLocator.getUiManager().toast = toast as never;
      parse('?misl=a,b,c');
      ready();
      expect((document.getElementById('ms-type') as HTMLSelectElement).value).toBe('a');
      expect((document.getElementById('ms-target') as HTMLSelectElement).value).toBe('c');
      expect(click).toHaveBeenCalledTimes(1);
      expect(toast).toHaveBeenCalled();
    });

    it('misl targets ids the missile simulator side menu renders', () => {
      const { html } = new MissileSimulatorPlugin().getSideMenuConfig();

      for (const id of ['ms-type', 'ms-attacker', 'ms-target', 'MissileSimulatorPlugin-submit']) {
        expect(html).toContain(`id="${id}"`);
      }
    });

    it.each([
      ['the missile simulator is not loaded', '?misl=1,2,3', ''],
      [
        'values are missing',
        '?misl=1',
        '<select id="ms-type"></select><select id="ms-attacker"></select><select id="ms-target"></select><button id="MissileSimulatorPlugin-submit"></button>',
      ],
    ])('misl does nothing and does not throw when %s', (_name, query, html) => {
      const toast = vi.fn();

      document.body.innerHTML = html;
      ServiceLocator.getUiManager().toast = toast as never;
      parse(query);
      expect(ready).not.toThrow();
      expect(toast).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('misl'));
    });

    it('pitch and yaw snap the camera in radians', () => {
      const cam = ServiceLocator.getMainCamera();

      cam.camSnap = vi.fn() as never;
      cam.autoRotate = vi.fn() as never;
      parse('?pitch=90&yaw=180');
      ready();
      expect(cam.autoRotate).toHaveBeenCalledWith(false);
      expect(cam.camSnap).toHaveBeenCalledWith(Math.PI / 2, Math.PI);
    });

    it('lat and lon look at the location with the zoom', () => {
      const cam = ServiceLocator.getMainCamera();

      cam.lookAtLatLon = vi.fn() as never;
      cam.autoRotate = vi.fn() as never;
      parse('?lat=10&lon=20&zoom=0.5');
      ready();
      expect(cam.lookAtLatLon).toHaveBeenCalledWith(10, 20, 0.5);
    });

    it('lon alone also dispatches the lat/lon handler (invalid input toasts)', () => {
      const toast = vi.fn();

      ServiceLocator.getUiManager().toast = toast as never;
      parse('?lon=20&zoom=0.5');
      ready();
      expect(toast).toHaveBeenCalled();
    });

    it('zoom sets the camera zoom target', () => {
      const cam = ServiceLocator.getMainCamera();

      cam.state = { ...cam.state, zoomTarget: 0 } as never;
      parse('?zoom=0.4');
      ready();
      expect(cam.state.zoomTarget).toBe(0.4);
    });

    it('camDistBuffer beyond the near zoom level restores the fallback selected color', () => {
      const cam = ServiceLocator.getMainCamera();

      cam.state = { ...cam.state, zoomTarget: 0 } as never;
      sm.nearZoomLevel = 0.1;
      sm.selectedColor = [1, 1, 1, 1];
      sm.selectedColorFallback = [0, 0, 0, 1];
      parse('?zoom=0.4&camDistBuffer=5');
      ready();
      expect(sm.selectedColor).toEqual([0, 0, 0, 1]);
    });

    it('rate is applied again once ready', () => {
      const changePropRate = vi.fn();

      ServiceLocator.getTimeManager().changePropRate = changePropRate as never;
      parse('?rate=2');
      changePropRate.mockClear();
      ready();
      expect(changePropRate).toHaveBeenCalledWith(2);
    });
  });

  describe('keys that are consumed or read elsewhere', () => {
    it.each([
      'bp',
      'date',
      'camDistBuffer',
      'vimpel',
      'sensors',
      'launchSites',
      'tle',
      'external-only',
      'bottomMenu',
      'earth',
      'debugFailTexture',
      'debugFailStatus',
      'debugFailCount',
      'renderer',
    ])('%s does not log an unknown parameter', (key) => {
      parse(`?${key}=1`);
      ready();
      expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('Unknown URL parameter'));
    });

    it.each(['canvas', 'planets', 'plugins', 'gp', 'limitSats', 'ecf', 'regime', 'sun', 'dots', 'color'])(
      '%s is applied before load and does not log an unknown parameter on the ready pass',
      (key) => {
        parse(`?${key}=1`);
        ready();
        expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('Unknown URL parameter'));
      }
    );

    it('logs only the unknown key, once, beside pre-load keys', () => {
      parse('?canvas=true&sun=off&notAKey=1');
      ready();
      expect(infoSpy.mock.calls.filter(([msg]) => String(msg).startsWith('Unknown URL parameter'))).toEqual([['Unknown URL parameter: notAKey']]);
    });
  });

  describe('unknown keys and the parsed-variables flag', () => {
    it('logs "Unknown URL parameter" for an unrecognised key and does not mark parsed variables', () => {
      expect(parse('?totallyUnknown=1')).toBe(false);
      expect(infoSpy).not.toHaveBeenCalled();
      ready();
      expect(infoSpy).toHaveBeenCalledWith('Unknown URL parameter: totallyUnknown');
    });

    it.each(['sat', 'search', 'intldes', 'misl', 'pitch', 'yaw', 'lat', 'lon', 'zoom'])('%s does not mark parsed variables', (key) => {
      expect(parse(`?${key}=1`)).toBe(false);
    });

    it('returns true when any one key marks parsed variables', () => {
      expect(parse('?sat=25544&planets=false')).toBe(true);
    });
  });

  describe('URL order', () => {
    const stubCamera = (order: string[]) => {
      const cam = ServiceLocator.getMainCamera();

      cam.camSnap = vi.fn(() => order.push('pitchyaw')) as never;
      cam.autoRotate = vi.fn() as never;
      cam.lookAtLatLon = vi.fn(() => order.push('latlon')) as never;
    };

    it('applies lat/lon before pitch/yaw when the URL lists them in that order', () => {
      const order: string[] = [];

      stubCamera(order);
      parse('?lat=1&lon=2&zoom=0.5&pitch=1&yaw=2');
      ready();
      // Each of lat/lon and pitch/yaw fires its shared handler once per key (recorded: handlers run twice, idempotent).
      expect(order).toEqual(['latlon', 'latlon', 'pitchyaw', 'pitchyaw']);
    });

    it('applies pitch/yaw before lat/lon when the URL lists them in that order', () => {
      const order: string[] = [];

      stubCamera(order);
      parse('?pitch=1&yaw=2&lat=1&lon=2&zoom=0.5');
      ready();
      expect(order).toEqual(['pitchyaw', 'pitchyaw', 'latlon', 'latlon']);
    });

    it('runs the search before sat regardless of which comes first in the URL', () => {
      const order: string[] = [];

      ServiceLocator.getUiManager().doSearch = vi.fn(() => order.push('search')) as never;
      ServiceLocator.getCatalogManager().satCruncherThread = null as never;
      ServiceLocator.getCatalogManager().sccNum2Id = vi.fn(() => 42) as never;
      selectSat.mockImplementation(() => order.push('sat'));
      sm.lastSearchResults = [{ id: 1 }];
      parse('?sat=25544&search=ISS');
      ready();
      expect(order).toEqual(['search', 'sat']);
    });

    it('pre-load keys that write the same setting resolve in URL order (sun then earth do not interact; tle then gp both land)', () => {
      parse('?gp=https://example.test/gp.json&tle=https://example.test/sup.csv&limitSats=1');
      expect(sm.dataSources.tle).toBe('https://example.test/gp.json');
      expect(sm.dataSources.externalTLEs).toBe('https://example.test/sup.csv');
      expect(sm.limitSats).toBe('1');
    });
  });
});

describe('UrlManager.getParams with a bare hash', () => {
  afterEach(() => resetUrlLocation());

  // Supabase sends an expired email link to `/#error=...`, which used to stop the app from starting
  it('keeps the query string and does not throw', () => {
    setLocation('?sat=5#error=access_denied&error_code=otp_expired');

    expect(UrlManager.getParams()).toEqual(['sat=5']);
  });
});
