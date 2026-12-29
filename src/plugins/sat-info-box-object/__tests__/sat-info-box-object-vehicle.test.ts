import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SatInfoBoxObject } from '@app/plugins/sat-info-box-object/sat-info-box-object';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const openColorbox = vi.hoisted(() => vi.fn());

vi.mock('@app/engine/utils/colorbox', () => ({ openColorbox }));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/engine/utils/colorbox'), { openColorbox: 'openColorbox' }]]);
});

describe('SatInfoBoxObject updateLaunchVehicleCorrelationTable_', () => {
  let plugin: SatInfoBoxObject;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const vehicleEl = () => document.getElementById('sat-vehicle') as HTMLElement;
  const satWith = (launchVehicle?: string) => ({ isMissile: () => false, launchVehicle }) as never;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new SatInfoBoxObject();
    websiteInit(plugin);
    document.querySelectorAll('#sat-vehicle').forEach((el) => el.remove());
    document.body.insertAdjacentHTML('beforeend', p().createObjectSection_());
    openColorbox.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns when the vehicle element has no parent', () => {
    const detached = vehicleEl();

    detached.remove();
    detached.textContent = 'untouched';
    const getSpy = vi.spyOn(document, 'getElementById').mockReturnValue(detached);

    p().updateLaunchVehicleCorrelationTable_(satWith('Juno II'));

    expect(detached.textContent).toBe('untouched');
    getSpy.mockRestore();
  });

  it('shows the booster type parsed from a missile description', () => {
    const missile = { isMissile: () => true, desc: 'Fake Missile (F101)', launchVehicle: '' };

    p().updateLaunchVehicleCorrelationTable_(missile);

    expect(missile.launchVehicle).toBe('F101');
    expect(vehicleEl().innerHTML).toBe('F101');
  });

  it.each([undefined, '', 'No booster type'])('shows no booster type for the missile description %j', (desc) => {
    const missile = { isMissile: () => true, desc, launchVehicle: 'old' };

    p().updateLaunchVehicleCorrelationTable_(missile);

    expect(missile.launchVehicle).toBe('');
    expect(vehicleEl().innerHTML).toBe('');
  });

  it('escapes the booster type of a missile', () => {
    p().updateLaunchVehicleCorrelationTable_({ isMissile: () => true, desc: 'X (<i>b</i>)', launchVehicle: '' });

    expect(vehicleEl().querySelector('i')).toBeNull();
    expect(vehicleEl().textContent).toBe('<i>b</i>');
  });

  it('shows unknown text for an unknown or missing launch vehicle', () => {
    p().updateLaunchVehicleCorrelationTable_(satWith('U'));
    const unknownText = vehicleEl().textContent;

    expect(unknownText).not.toBe('');
    expect(vehicleEl().classList.contains('pointable')).toBe(false);

    p().updateLaunchVehicleCorrelationTable_(satWith(undefined));
    expect(vehicleEl().textContent).toBe(unknownText);
  });

  it('shows plain text without a link for a vehicle with no known page', () => {
    p().updateLaunchVehicleCorrelationTable_(satWith('NoSuchRocket-9'));

    expect(vehicleEl().textContent).toBe('NoSuchRocket-9');
    expect(vehicleEl().querySelector('a')).toBeNull();
    expect(vehicleEl().classList.contains('pointable')).toBe(false);
  });

  it('makes a known vehicle link clickable and opens it in a colorbox', () => {
    p().updateLaunchVehicleCorrelationTable_(satWith('Juno II'));

    const el = vehicleEl();
    const link = el.querySelector('a') as HTMLAnchorElement;

    expect(link).not.toBeNull();
    expect(el.classList.contains('pointable')).toBe(true);

    const evt = new MouseEvent('click', { bubbles: true, cancelable: true });

    el.dispatchEvent(evt);
    expect(evt.defaultPrevented).toBe(true);
    expect(openColorbox).toHaveBeenCalledWith(link.href);
  });

  it('removes the pointable class left from a previous satellite', () => {
    p().updateLaunchVehicleCorrelationTable_(satWith('Juno II'));
    p().updateLaunchVehicleCorrelationTable_(satWith('NoSuchRocket-9'));

    expect(vehicleEl().classList.contains('pointable')).toBe(false);
  });
});
