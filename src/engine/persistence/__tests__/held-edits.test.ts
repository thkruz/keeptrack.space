import { describe, expect, it } from 'vitest';
import { mergeUnrelatedEdit, rebaseEdit } from '../held-edits';
import { StorageKey } from '../storage-key';

const LISTS = StorageKey.SATELLITE_LISTS;
const collection = (lists: { name: string; sccNums: string[] }[]) => JSON.stringify({ version: '1.4', lists });
const listsOf = (raw: string | null) => (JSON.parse(raw ?? '{"lists":[]}') as { lists: { name: string; sccNums: string[] }[] }).lists;

describe('mergeUnrelatedEdit (a collection made on nothing, carried onto the server value)', () => {
  const server = collection([
    { name: 'Default', sccNums: ['58435'] },
    { name: 'Other', sccNums: ['39084'] },
  ]);

  it('never replaces a server list of the same name; other contents are kept under a free name', () => {
    const merged = mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: ['25544'] }]), server);

    expect(listsOf(merged)).toEqual([...listsOf(server), { name: 'Default (2)', sccNums: ['25544'] }]);
  });

  it('picks the next free name when the first is taken', () => {
    const onto = collection([
      { name: 'Default', sccNums: ['1'] },
      { name: 'Default (2)', sccNums: ['2'] },
    ]);
    const merged = mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: ['3'] }]), onto);

    expect(listsOf(merged).map((list) => list.name)).toEqual(['Default', 'Default (2)', 'Default (3)']);
  });

  it('drops a duplicate (same entries in any order) and an empty list of the same name', () => {
    const onto = collection([{ name: 'Default', sccNums: ['1', '2'] }]);

    expect(listsOf(mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: ['2', '1'] }]), onto))).toEqual(listsOf(onto));
    expect(listsOf(mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: [] }]), onto))).toEqual(listsOf(onto));
  });

  it('drops a list of the same name whose entries the account list all holds already', () => {
    const onto = collection([{ name: 'Default', sccNums: ['1', '2', '3'] }]);

    expect(listsOf(mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: ['3', '1'] }]), onto))).toEqual(listsOf(onto));
    expect(listsOf(mergeUnrelatedEdit(LISTS, collection([{ name: 'Default', sccNums: ['1', '4'] }]), onto)).map((list) => list.name)).toEqual(['Default', 'Default (2)']);
  });

  it('adds lists the server lacks and keeps the server scalars', () => {
    const merged = mergeUnrelatedEdit(LISTS, JSON.stringify({ version: '1.3', lists: [{ name: 'Mine', sccNums: ['5'] }] }), server);

    expect(JSON.parse(merged ?? '{}').version).toBe('1.4');
    expect(listsOf(merged).map((list) => list.name)).toEqual(['Default', 'Other', 'Mine']);
  });

  it('a scalar key or a value that does not parse: the edit wins as before', () => {
    expect(mergeUnrelatedEdit(StorageKey.COLOR_SCHEME, 'a', 'b')).toBe('a');
    expect(mergeUnrelatedEdit(LISTS, 'not json', server)).toBe('not json');
  });
});

describe('maps of values (shortcut and colour overrides): the newer edit of an entry is kept whole, never mixed', () => {
  const SHORTCUTS = StorageKey.SHORTCUT_OVERRIDES;
  const COLORS = StorageKey.COLOR_SCHEME_OVERRIDES;
  const parse = (raw: string | null): unknown => JSON.parse(raw ?? 'null');

  it('a shortcut set before the first download replaces the server binding of that shortcut and keeps the others', () => {
    const server = JSON.stringify({ x: { key: 'j' }, y: { key: 'y' } });
    const merged = mergeUnrelatedEdit(SHORTCUTS, JSON.stringify({ x: { key: 'k', code: 'KeyK' } }), server);

    expect(parse(merged)).toEqual({ x: { key: 'k', code: 'KeyK' }, y: { key: 'y' } });
  });

  it('a colour set before the first download replaces the server colour of that entry and keeps the others', () => {
    const server = JSON.stringify({ s: { a: [0, 1, 0, 1], b: [1, 1, 1, 1] } });
    const merged = mergeUnrelatedEdit(COLORS, JSON.stringify({ s: { a: [0.5, 0, 0, 1] } }), server);

    expect(parse(merged)).toEqual({ s: { a: [0.5, 0, 0, 1], b: [1, 1, 1, 1] } });
  });

  it('a newer shortcut edit replaces a binding another device changed meanwhile, without its fields', () => {
    const base = JSON.stringify({ x: { key: 'a', code: 'KeyA' } });
    const onto = JSON.stringify({ x: { key: 'j', code: 'KeyJ', ctrl: true } });

    expect(parse(rebaseEdit(SHORTCUTS, base, JSON.stringify({ x: { key: 'k', code: 'KeyK' } }), onto))).toEqual({ x: { key: 'k', code: 'KeyK' } });
  });

  it('two devices edit the same colour: the newer edit replaces the whole colour; a colour only one side changed is kept', () => {
    const base = JSON.stringify({ s: { a: [1, 0, 0, 1], b: [0, 0, 0, 1] } });
    const edited = JSON.stringify({ s: { a: [0.5, 0, 0, 1], b: [0, 0, 0, 1] } });
    const onto = JSON.stringify({ s: { a: [0, 1, 0, 1], b: [0.2, 0.2, 0.2, 1] } });

    expect(parse(rebaseEdit(COLORS, base, edited, onto))).toEqual({ s: { a: [0.5, 0, 0, 1], b: [0.2, 0.2, 0.2, 1] } });
    expect(parse(rebaseEdit(COLORS, base, edited, onto, false))).toEqual({ s: { a: [0, 1, 0, 1], b: [0.2, 0.2, 0.2, 1] } });
  });
  it('a scheme both devices first override between syncs: each colour is kept, and a colour both set is the newer side', () => {
    const base = JSON.stringify({ t: { a: [1, 1, 1, 1] } });
    const edited = JSON.stringify({ t: { a: [1, 1, 1, 1] }, s: { a: [1, 0, 0, 1], c: [0, 0, 1, 1] } });
    const onto = JSON.stringify({ t: { a: [1, 1, 1, 1] }, s: { b: [0, 1, 0, 1], c: [1, 1, 0, 1] } });

    expect(parse(rebaseEdit(COLORS, base, edited, onto))).toEqual({ t: { a: [1, 1, 1, 1] }, s: { a: [1, 0, 0, 1], b: [0, 1, 0, 1], c: [0, 0, 1, 1] } });
    expect(parse(rebaseEdit(COLORS, base, edited, onto, false))).toEqual({ t: { a: [1, 1, 1, 1] }, s: { a: [1, 0, 0, 1], b: [0, 1, 0, 1], c: [1, 1, 0, 1] } });
  });

  it('a reset removes a value only when it is newer than the other device change of that value', () => {
    const base = JSON.stringify({ x: { key: 'a' }, y: { key: 'y' } });
    const edited = JSON.stringify({});
    const onto = JSON.stringify({ x: { key: 'j' }, y: { key: 'y' } });

    expect(parse(rebaseEdit(SHORTCUTS, base, edited, onto, false))).toEqual({ x: { key: 'j' } });
    expect(parse(rebaseEdit(SHORTCUTS, base, edited, onto))).toEqual({});
    expect(parse(rebaseEdit(SHORTCUTS, base, null, onto, false))).toEqual({ x: { key: 'j' } });
  });

  it('a colour reset removes the colour only when it is newer than the other device change of that colour', () => {
    const base = JSON.stringify({ s: { a: [1, 0, 0, 1], b: [0, 0, 0, 1] } });
    const onto = JSON.stringify({ s: { a: [0, 1, 0, 1], b: [0, 0, 0, 1] } });

    expect(parse(rebaseEdit(COLORS, base, JSON.stringify({ s: {} }), onto, false))).toEqual({ s: { a: [0, 1, 0, 1] } });
    expect(parse(rebaseEdit(COLORS, base, JSON.stringify({}), onto, false))).toEqual({ s: { a: [0, 1, 0, 1] } });
    expect(parse(rebaseEdit(COLORS, base, JSON.stringify({}), onto))).toEqual({});
  });
});
