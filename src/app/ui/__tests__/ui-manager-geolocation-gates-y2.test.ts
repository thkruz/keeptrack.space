/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive a private static UI updater. */
import { UiGeolocation } from '@app/app/ui/ui-manager-geolocation';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('UiGeolocation gates y2', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('useCurrentGeolocationAsSensor', () => {
    const stubEnv = (protocol: string) => {
      const getCurrentPosition = vi.fn();

      vi.stubGlobal('location', { protocol });
      Object.defineProperty(globalThis.navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });

      return getCurrentPosition;
    };

    afterEach(() => {
      Reflect.deleteProperty(globalThis.navigator, 'geolocation');
    });

    it('asks for the position over https on a phone that has not used it yet', () => {
      const getCurrentPosition = stubEnv('https:');

      settingsManager.geolocationUsed = false;
      settingsManager.isMobileModeEnabled = true;

      UiGeolocation.useCurrentGeolocationAsSensor();

      expect(getCurrentPosition).toHaveBeenCalledWith(UiGeolocation.updateSensorPosition);
    });

    it.each([
      ['http', 'http:', false, true],
      ['already used', 'https:', true, true],
      ['desktop', 'https:', false, false],
    ])('does not ask when %s', (_label, protocol, used, mobile) => {
      const getCurrentPosition = stubEnv(protocol);

      settingsManager.geolocationUsed = used;
      settingsManager.isMobileModeEnabled = mobile;

      UiGeolocation.useCurrentGeolocationAsSensor();

      expect(getCurrentPosition).not.toHaveBeenCalled();
    });
  });

  describe('updateCustomSensorUi_', () => {
    const setGeo = (geo: unknown) => {
      settingsManager.geolocation = geo as never;
    };

    it('throws a specific message for each missing field', () => {
      setGeo(null);
      expect(() => UiGeolocation['updateCustomSensorUi_']()).toThrow('geolocation is not defined');
      setGeo({ lat: 'x', lon: 1, alt: 1 });
      expect(() => UiGeolocation['updateCustomSensorUi_']()).toThrow('geolocation.lat is not valid');
      setGeo({ lat: 1, lon: undefined, alt: 1 });
      expect(() => UiGeolocation['updateCustomSensorUi_']()).toThrow('geolocation.lon is not valid');
      setGeo({ lat: 1, lon: 1, alt: null });
      expect(() => UiGeolocation['updateCustomSensorUi_']()).toThrow('geolocation.alt is not valid');
    });

    it('logs a debug message instead of throwing when the custom sensor UI is absent', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      setGeo({ lat: 10, lon: 20, alt: 0.1 });
      document.getElementById('cs-lat')?.remove();

      UiGeolocation['updateCustomSensorUi_']();

      expect(debug).toHaveBeenCalledWith('Error updating custom sensor UI. Is the plugin loaded?');
    });

    it('fills the custom sensor form as a telescope with locked ranges', () => {
      const ids = ['cs-lat', 'cs-lon', 'cs-hei', 'cs-minaz', 'cs-maxaz', 'cs-minel', 'cs-maxel', 'cs-minrange', 'cs-maxrange', 'cs-uiName'];
      const divs = ['cs-minaz-div', 'cs-maxaz-div', 'cs-minel-div', 'cs-maxel-div', 'cs-minrange-div', 'cs-maxrange-div', 'sensor-type', 'sensor-country'];

      KeepTrack.getInstance().containerRoot.insertAdjacentHTML(
        'beforeend',
        `${ids.map((id) => `<input id="${id}" ${id === 'cs-uiName' ? 'value="My Scope"' : ''} />`).join('')}
         <input id="cs-telescope" type="checkbox" />
         ${divs.map((id) => `<div id="${id}"></div>`).join('')}
         <div id="sensor-info-title"></div>`
      );
      setGeo({ lat: 10, lon: 20, alt: 0.5 });

      UiGeolocation['updateCustomSensorUi_']();
      vi.advanceTimersByTime(500);

      expect((getEl('cs-lat') as HTMLInputElement).value).toBe('10');
      expect((getEl('cs-lon') as HTMLInputElement).value).toBe('20');
      expect((getEl('cs-hei') as HTMLInputElement).value).toBe('0.5');
      expect((getEl('cs-telescope') as HTMLInputElement).checked).toBe(true);
      expect((getEl('cs-minaz') as HTMLInputElement).disabled).toBe(true);
      expect((getEl('cs-maxrange') as HTMLInputElement).value).toBe('50000');
      expect(getEl('cs-minel-div')!.style.display).toBe('none');
      expect(getEl('sensor-type')!.textContent).toBe('Telescope');
      expect(getEl('sensor-info-title')!.textContent).toContain('My Scope');
    });
  });
});
