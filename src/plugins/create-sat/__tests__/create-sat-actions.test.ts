import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { applySunSyncInclination, cloneSelectedSatellite, writeAdvancedFields } from '@app/plugins/create-sat/create-sat-actions';
import { advancedFieldMessage } from '@app/plugins/create-sat/create-sat-validation';
import { walkerErrorMessage } from '@app/plugins/create-sat/create-sat-walker';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { SpaceObjectType } from 'ootk';
import { vi } from 'vitest';

const P = 'createSat';
const FIELDS = ['scc', 'intl', 'year', 'day', 'inc', 'rasc', 'ecen', 'argPe', 'meana', 'meanmo', 'per', 'type', 'country', 'name'];

const mount = (ids: string[] = FIELDS): void => {
  document.body.innerHTML = ids.map((id) => `<input id="${P}-${id}" />`).join('');
};
const val = (id: string): string => (document.getElementById(`${P}-${id}`) as HTMLInputElement).value;
const setVal = (id: string, value: string): void => {
  (document.getElementById(`${P}-${id}`) as HTMLInputElement).value = value;
};

const TLE1 = '1 25544U 98067A   26001.50000000  .00016717  00000-0  10270-3 0  9006';
const TLE2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000    19';

describe('writeAdvancedFields', () => {
  beforeEach(() => mount());
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('writes the supplied fields, skips undefined ones and ignores ids that do not exist', () => {
    setVal('inc', 'keep');
    writeAdvancedFields(P, { scc: '90001', inc: undefined, meanmo: '15.5', src: 'nowhere' });

    expect(val('scc')).toBe('90001');
    expect(val('inc')).toBe('keep');
    expect(val('meanmo')).toBe('15.5');
  });

  it('fires input on mean motion and eccentricity so derived readouts refresh', () => {
    const meanmo = vi.fn();
    const ecen = vi.fn();

    document.getElementById(`${P}-meanmo`)!.addEventListener('input', meanmo);
    document.getElementById(`${P}-ecen`)!.addEventListener('input', ecen);
    writeAdvancedFields(P, { inc: '010.0000' });

    expect(meanmo).toHaveBeenCalledTimes(1);
    expect(ecen).toHaveBeenCalledTimes(1);
  });

  it('does not throw when the readout inputs are absent', () => {
    mount(['inc']);
    writeAdvancedFields(P, { inc: '5' });

    expect(val('inc')).toBe('5');
  });
});

describe('applySunSyncInclination', () => {
  beforeEach(() => mount());
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('writes a retrograde sun-synchronous inclination for a LEO mean motion', () => {
    setVal('meanmo', '14.8');
    setVal('ecen', '0001000');

    expect(applySunSyncInclination(P)).toBe(true);
    expect(val('inc')).toMatch(/^\d{3}\.\d{4}$/u);
    const inc = parseFloat(val('inc'));

    expect(inc).toBeGreaterThan(97);
    expect(inc).toBeLessThan(99.5);
  });

  it('accepts a decimal eccentricity and treats an unparsable one as circular', () => {
    setVal('meanmo', '14.8');
    setVal('ecen', '0.001');
    applySunSyncInclination(P);
    const withDecimal = val('inc');

    setVal('ecen', '0001000');
    applySunSyncInclination(P);
    expect(withDecimal).toBe(val('inc'));

    setVal('ecen', 'garbage');
    expect(applySunSyncInclination(P)).toBe(true);
    expect(parseFloat(val('inc'))).toBeGreaterThan(97);
  });

  it.each(['', '0', '-3', 'abc', 'Infinity', '1.0000', '1.00277', '19.0'])('returns false and leaves inclination alone for mean motion "%s"', (meanmo) => {
    setVal('meanmo', meanmo);
    setVal('inc', 'unchanged');

    expect(applySunSyncInclination(P)).toBe(false);
    expect(val('inc')).toBe('unchanged');
  });

  it('returns false when the mean motion field does not exist', () => {
    document.body.innerHTML = '';

    expect(applySunSyncInclination(P)).toBe(false);
  });
});

describe('cloneSelectedSatellite', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    mount();
    (ServiceLocator.getCatalogManager() as unknown as { objectCache: unknown[] }).objectCache = [{ isSatellite: () => true, country: 'ANALSAT', sccNum: '90007' }];
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const select = (sat: unknown) => {
    mockSelection({ getSelectedSat: () => sat });
  };
  const sat = (over: Record<string, unknown> = {}) => ({
    isSatellite: () => true,
    tle1: TLE1,
    tle2: TLE2,
    name: 'ISS (ZARYA)',
    type: SpaceObjectType.PAYLOAD,
    country: 'ISS',
    ...over,
  });

  it('copies the elements into the Advanced tab and uses the lowest free analyst slot', () => {
    select(sat());

    expect(cloneSelectedSatellite(P)).toBe(true);
    expect(val('scc')).toBe('90007');
    expect(val('intl')).toBe('98067A');
    expect(val('inc')).toBe('051.6400');
    expect(val('ecen')).toBe('0006317');
    expect(val('year')).toBe('26');
    expect(val('name')).toBe('ISS (ZARYA)');
    expect(val('type')).toBe('1');
    expect(val('country')).toBe('ISS');
  });

  it('truncates long names to 24 characters and defaults the country to TBD', () => {
    select(sat({ name: 'A'.repeat(40), country: '' }));
    cloneSelectedSatellite(P);

    expect(val('name')).toBe('A'.repeat(24));
    expect(val('country')).toBe('TBD');
  });

  it('keeps the existing SCC when no analyst slot is free', () => {
    (ServiceLocator.getCatalogManager() as unknown as { objectCache: unknown[] }).objectCache = [];
    setVal('scc', '12345');
    select(sat());
    cloneSelectedSatellite(P);

    expect(val('scc')).toBe('12345');
  });

  it.each([
    [SpaceObjectType.PAYLOAD, '1'],
    [SpaceObjectType.ROCKET_BODY, '2'],
    [SpaceObjectType.DEBRIS, '3'],
    [SpaceObjectType.UNKNOWN, '4'],
  ])('maps object type %s to form type %s', (type, expected) => {
    select(sat({ type }));
    cloneSelectedSatellite(P);

    expect(val('type')).toBe(expected);
  });

  it('returns false for no selection, a non-satellite or a satellite without a TLE', () => {
    select(null);
    expect(cloneSelectedSatellite(P)).toBe(false);
    select({ isSatellite: () => false });
    expect(cloneSelectedSatellite(P)).toBe(false);
    select(sat({ tle1: '' }));
    expect(cloneSelectedSatellite(P)).toBe(false);
    expect(val('inc')).toBe('');
  });
});

describe('advancedFieldMessage', () => {
  it('names the field and range for degree and plain ranges', () => {
    expect(advancedFieldMessage('inc')).toMatch(/0 and 180 degrees/u);
    expect(advancedFieldMessage('day')).toMatch(/between 1 and 366\.99999999\./u);
  });

  it.each([
    ['meanmo', /18 revolutions/u],
    ['per', /positive number of minutes/u],
    ['ecen', /Eccentricity must be/u],
    ['year', /Epoch year must be/u],
    ['scc', /Invalid NORAD ID/u],
    ['unknown-field', /Invalid input parameters/u],
  ])('has a specific message for %s', (key, pattern) => {
    expect(advancedFieldMessage(key)).toMatch(pattern);
  });
});

describe('walkerErrorMessage', () => {
  it('returns the localized text for a code', () => {
    expect(walkerErrorMessage({ code: 'altitude' })).toBe('Altitude must be 160 to 400000 km.');
  });

  it('fills every placeholder from the detail values', () => {
    expect(walkerErrorMessage({ code: 'noSlots', detail: { free: 2, needed: 9 } })).toBe('Not enough free analyst slots (2 free, 9 needed).');
    expect(walkerErrorMessage({ code: 'phasing', detail: { max: 4 } })).toBe('Phasing (F) must be a whole number from 0 to 4.');
  });
});
