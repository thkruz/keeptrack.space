import { AnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { t7e } from '@app/engine/locales/keys';
import { advancedFieldMessage, TleInputParams, validateAdvancedFields } from '@app/plugins/create-sat/create-sat-validation';

const valid = (): TleInputParams => ({
  scc: '90001',
  type: '1',
  country: 'US',
  inc: '051.6400',
  meanmo: '15.5',
  rasc: '208.9163',
  ecen: '0006317',
  argPe: '069.9862',
  meana: '025.2906',
  epochyr: '26',
  epochday: '001.50000000',
  source: 'Analyst',
  name: 'TEST',
  period: '92.9',
});

describe('validateAdvancedFields identity rules', () => {
  afterEach(() => {
    AnalystSlotReservations.releaseAll('identity-test');
  });

  it('accepts a complete identity', () => {
    expect(validateAdvancedFields(valid())).toEqual([]);
  });

  it.each([
    ['below the analyst range', '89999'],
    ['above the analyst range', '100000'],
    ['non-numeric', 'ABCDE'],
    ['empty', ''],
  ])('flags an scc that is %s with the range message', (_label, scc) => {
    const errors = validateAdvancedFields({ ...valid(), scc });

    expect(errors).toEqual([{ id: 'scc', fields: ['scc'], message: advancedFieldMessage('scc') }]);
  });

  it('accepts the range edges and trims whitespace around the id', () => {
    expect(validateAdvancedFields({ ...valid(), scc: '90000' })).toEqual([]);
    expect(validateAdvancedFields({ ...valid(), scc: ' 99999 ' })).toEqual([]);
  });

  it('flags a reserved analyst slot with the trimmed id in the message', () => {
    AnalystSlotReservations.reserve('90005', 'identity-test');

    const errors = validateAdvancedFields({ ...valid(), scc: ' 90005 ' });

    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe('scc');
    expect(errors[0].message).toBe(t7e('plugins.CreateSat.errorMsgs.noradIdReserved').replace('{id}', '90005'));
  });

  it.each(['0', '5', '', 'x'])('flags object type %j', (type) => {
    const errors = validateAdvancedFields({ ...valid(), type });

    expect(errors).toEqual([{ id: 'type', fields: ['type'], message: t7e('plugins.CreateSat.errorMsgs.invalidType') }]);
  });

  it.each(['1', '2', '3', '4'])('accepts object type %s', (type) => {
    expect(validateAdvancedFields({ ...valid(), type })).toEqual([]);
  });

  it('flags a missing country', () => {
    const errors = validateAdvancedFields({ ...valid(), country: '' });

    expect(errors).toEqual([{ id: 'country', fields: ['country'], message: t7e('plugins.CreateSat.errorMsgs.invalidCountry') }]);
  });

  it.each(['', '   '])('flags a blank name %j', (name) => {
    const errors = validateAdvancedFields({ ...valid(), name });

    expect(errors).toEqual([{ id: 'name', fields: ['name'], message: t7e('plugins.CreateSat.errorMsgs.invalidName') }]);
  });

  it.each(['', '   '])('flags a blank source %j under the src field', (source) => {
    const errors = validateAdvancedFields({ ...valid(), source });

    expect(errors).toEqual([{ id: 'src', fields: ['src'], message: t7e('plugins.CreateSat.errorMsgs.invalidSource') }]);
  });

  it('reports every identity failure at once, in form order', () => {
    const errors = validateAdvancedFields({ ...valid(), scc: '1', type: '9', country: '', name: '', source: '' });

    expect(errors.map((e) => e.id)).toEqual(['scc', 'type', 'country', 'name', 'src']);
  });
});
