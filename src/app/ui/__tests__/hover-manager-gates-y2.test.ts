/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private hover helpers directly. */
import { HoverManager } from '@app/app/ui/hover-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { getEl } from '@app/engine/utils/get-el';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('HoverManager gates y2', () => {
  let hoverManager: HoverManager;

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.enableHoverOverlay = true;
    hoverManager = new HoverManager();
    hoverManager.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('planet_', () => {
    const useBody = (body: Record<string, unknown> | null) => {
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: vi.fn(() => body) } as never);
    };
    const makeBody = (orbitalPeriod: number, extra: Record<string, unknown> = {}) => ({
      orbitalPeriod,
      typeToString: () => 'Planet',
      meanDistanceToSun: 149_597_870.7,
      ...extra,
    });

    it('leaves the box untouched when the body is unknown', () => {
      useBody(null);
      getEl('sat-hoverbox1')!.textContent = 'before';

      hoverManager['planet_']({ name: 'Nowhere' } as never);

      expect(getEl('sat-hoverbox1')!.textContent).toBe('before');
    });

    it('shows the orbital period in days for short orbits', () => {
      useBody(makeBody(86400 * 10));

      hoverManager['planet_']({ name: 'Mars' } as never);

      expect(getEl('sat-hoverbox1')!.textContent).toBe('Mars - (Planet)');
      expect(getEl('sat-hoverbox2')!.style.display).toBe('block');
      expect(getEl('sat-hoverbox3')!.textContent).toBe(t7e('hoverManager.orbitPeriodDays').replace('{days}', '10.0'));
    });

    it('shows the orbital period in years for long orbits', () => {
      useBody(makeBody(86400 * 365.25 * 11));

      hoverManager['planet_']({ name: 'Jupiter' } as never);

      expect(getEl('sat-hoverbox3')!.textContent).toBe(t7e('hoverManager.orbitPeriodYears').replace('{years}', '11.00'));
    });

    it('hides the period and distance lines when they are not finite', () => {
      useBody(makeBody(Number.NaN, { meanDistanceToSun: Number.NaN }));

      hoverManager['planet_']({ name: 'Sun' } as never);

      expect(getEl('sat-hoverbox2')!.textContent).toBe('');
      expect(getEl('sat-hoverbox2')!.style.display).toBe('none');
      expect(getEl('sat-hoverbox3')!.textContent).toBe('');
      expect(getEl('sat-hoverbox3')!.style.display).toBe('none');
    });

    it('reports a moon distance from its parent', () => {
      useBody(makeBody(86400 * 27, { parentBody: 'Earth', semiMajorAxisKm: 384400 }));

      hoverManager['planet_']({ name: 'Moon' } as never);

      expect(getEl('sat-hoverbox2')!.textContent).toBe(t7e('hoverManager.distanceFromParent').replace('{parent}', 'Earth').replace('{km}', Math.round(384400).toLocaleString()));
    });
  });

  describe('hoverOverNothing_', () => {
    it('returns false when the hover box is already hidden', () => {
      getEl('sat-hoverbox')!.style.display = 'none';

      expect(hoverManager['hoverOverNothing_']()).toBe(false);
    });

    it('returns false when the overlay is disabled', () => {
      getEl('sat-hoverbox')!.style.display = 'flex';
      settingsManager.enableHoverOverlay = false;

      expect(hoverManager['hoverOverNothing_']()).toBe(false);
      expect(getEl('sat-hoverbox')!.style.display).toBe('flex');
    });

    it('hides the box and resets the cursor otherwise', () => {
      const setCursor = vi.fn();

      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ setCursor } as never);
      getEl('sat-hoverbox')!.style.display = 'flex';

      expect(hoverManager['hoverOverNothing_']()).toBe(true);
      expect(getEl('sat-hoverbox')!.style.display).toBe('none');
      expect(setCursor).toHaveBeenCalledWith('default');
    });
  });

  describe('launchSite_', () => {
    it('prints name, site and country', () => {
      hoverManager['launchSite_']({ name: 'Cape', site: 'LC-39A', country: 'USA' } as never);

      expect(getEl('sat-hoverbox1')!.textContent).toBe('Cape');
      expect(getEl('sat-hoverbox2')!.textContent).toBe('LC-39A');
      expect(getEl('sat-hoverbox3')!.textContent).toBe('USA');
    });

    it('falls back to the unknown labels', () => {
      hoverManager['launchSite_']({} as never);

      expect(getEl('sat-hoverbox1')!.textContent).toBe(t7e('hoverManager.unknownLaunchSite'));
      expect(getEl('sat-hoverbox2')!.textContent).toBe(t7e('hoverManager.unknownSite'));
      expect(getEl('sat-hoverbox3')!.textContent).toBe(t7e('hoverManager.unknownCountry'));
    });
  });

  describe('setHoverDotColor_', () => {
    const makeGl = () => ({ ARRAY_BUFFER: 1, bufferSubData: vi.fn() });

    it('restores the previous satellite color from the current scheme', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn(() => ({ id: 3 })) } as never);
      const gl = makeGl();
      const scheme = {
        currentColorScheme: { update: vi.fn(() => ({ color: [0.5, 0.25, 0.75, 1] })) },
        colorData: new Float32Array(40),
      };

      hoverManager.lasthoveringSat = 3;
      hoverManager['setHoverDotColor_'](gl as never, true, false, scheme as never);

      expect(Array.from(scheme.colorData.slice(12, 16))).toEqual([0.5, 0.25, 0.75, 1]);
      expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
      expect(gl.bufferSubData.mock.calls[0][1]).toBe(3 * 16);
    });

    it('uses currentColorSchemeUpdate when no scheme object exists', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn(() => ({ id: 1 })) } as never);
      const gl = makeGl();
      const scheme = {
        currentColorScheme: null,
        currentColorSchemeUpdate: vi.fn(() => ({ color: [1, 0, 0, 1] })),
        colorData: new Float32Array(8),
      };

      hoverManager.lasthoveringSat = 1;
      hoverManager['setHoverDotColor_'](gl as never, true, false, scheme as never);

      expect(scheme.currentColorSchemeUpdate).toHaveBeenCalledTimes(1);
      expect(scheme.colorData[4]).toBe(1);
    });

    it('does nothing for the old sat when it is missing from the catalog', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn(() => null) } as never);
      const gl = makeGl();

      hoverManager['setHoverDotColor_'](gl as never, true, false, { colorData: new Float32Array(8) } as never);

      expect(gl.bufferSubData).not.toHaveBeenCalled();
    });

    it('paints the new hovered satellite with the hover color', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn() } as never);
      const gl = makeGl();

      settingsManager.hoverColor = [0, 1, 0, 1] as never;
      hoverManager.hoveringSat = 5;
      hoverManager['setHoverDotColor_'](gl as never, false, true, {} as never);

      expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
      expect(gl.bufferSubData.mock.calls[0][1]).toBe(5 * 16);
      expect(Array.from(gl.bufferSubData.mock.calls[0][2] as Float32Array)).toEqual([0, 1, 0, 1]);
    });
  });
});
