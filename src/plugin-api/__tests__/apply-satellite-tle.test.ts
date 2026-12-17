import { ServiceLocator } from '@app/engine/core/service-locator';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import type { TleLine1, TleLine2 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { vi } from 'vitest';
import { applySatelliteTle, PluginApiUnavailableError } from '../catalog-commands';

describe('applySatelliteTle', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('throws PluginApiUnavailableError without a catalog', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValueOnce(null as never);
    expect(() => applySatelliteTle(0, defaultSat.tle1, defaultSat.tle2)).toThrow(PluginApiUnavailableError);
  });

  it('returns satrec-error for an unreadable TLE and sends nothing', () => {
    const catalogManager = ServiceLocator.getCatalogManager();
    const send = vi.spyOn(catalogManager.satCruncherThread, 'sendSatEdit');

    expect(applySatelliteTle(0, 'not a tle' as TleLine1, 'not a tle' as TleLine2)).toBe('satrec-error');
    expect(send).not.toHaveBeenCalled();
  });

  it('applies a TLE: cruncher, orbit buffer, the object and its country', () => {
    const catalogManager = ServiceLocator.getCatalogManager();
    const send = vi.spyOn(catalogManager.satCruncherThread, 'sendSatEdit');
    const orbit = vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData');
    const sat = catalogManager.getSat(0);

    expect(sat).not.toBeNull();
    expect(applySatelliteTle(0, defaultSat.tle1, defaultSat.tle2, { country: 'XX' })).toBe('applied');
    expect(send).toHaveBeenCalledWith(0, defaultSat.tle1, defaultSat.tle2, true);
    expect(orbit).toHaveBeenCalledWith(0, defaultSat.tle1, defaultSat.tle2);
    expect(sat!.tle1).toBe(defaultSat.tle1);
    expect(sat!.country).toBe('XX');
    expect(sat!.active).toBe(true);
  });
});
