import { TleInputParams, validateAdvancedFields } from '@app/plugins/create-sat/create-sat-validation';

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

const ids = (v: TleInputParams): string[] => validateAdvancedFields(v).map((e) => e.id);

describe('validateAdvancedFields element rules', () => {
  it('accepts a complete element set', () => {
    expect(ids(valid())).toEqual([]);
  });

  it.each([
    ['year', { epochyr: 'abc' }],
    ['year', { epochyr: '1800' }],
    ['day', { epochday: '0' }],
    ['day', { epochday: '367' }],
    ['inc', { inc: '181' }],
    ['inc', { inc: '' }],
    ['rasc', { rasc: '360.1' }],
    ['ecen', { ecen: '1.5' }],
    ['argPe', { argPe: '-1' }],
    ['meana', { meana: 'x' }],
  ])('flags %s for %j', (id, patch) => {
    expect(ids({ ...valid(), ...patch })).toEqual([id]);
  });

  it('keeps the range edges valid', () => {
    expect(ids({ ...valid(), inc: '180', rasc: '360', argPe: '0', meana: '360', epochday: '1' })).toEqual([]);
  });

  it('accepts a bare one- or two-digit epoch year and a four-digit year in range', () => {
    expect(ids({ ...valid(), epochyr: '5' })).toEqual([]);
    expect(ids({ ...valid(), epochyr: '2026' })).toEqual([]);
  });

  it('reports every bad element at once, in form order', () => {
    const bad = { ...valid(), epochyr: 'zz', epochday: '0', inc: '999', rasc: '999', ecen: '1.5', argPe: '999', meana: '999' };

    expect(ids(bad)).toEqual(['year', 'day', 'inc', 'rasc', 'ecen', 'argPe', 'meana']);
  });

  it('attaches the field range message to each flagged element', () => {
    const [error] = validateAdvancedFields({ ...valid(), inc: '181' });

    expect(error.fields).toEqual(['inc']);
    expect(error.message).toContain('180');
  });
});
