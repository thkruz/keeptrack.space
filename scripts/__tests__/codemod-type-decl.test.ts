import { declaresOnlyType } from '../codemods/type-decl.mjs';

describe('codemod declaresOnlyType', () => {
  it('matches an exported interface or type alias (needs \s and \b to survive)', () => {
    expect(declaresOnlyType('export interface Foo {}', 'Foo')).toBe(true);
    expect(declaresOnlyType('export declare type Foo = 1;', 'Foo')).toBe(true);
    expect(declaresOnlyType('export type FooBar = 1;', 'Foo')).toBe(false);
  });

  it('is false when the name is also a value (class merged with interface)', () => {
    expect(declaresOnlyType('export interface Foo {}\nexport class Foo {}', 'Foo')).toBe(false);
    expect(declaresOnlyType('export type Foo = 1;\nexport const Foo = 1;', 'Foo')).toBe(false);
  });
});
