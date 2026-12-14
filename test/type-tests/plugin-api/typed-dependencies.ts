/**
 * Compile-time contract of typed plugin dependencies (docs/plugin-api.md, "Plugin dependencies").
 * Checked by `npm run typecheck:plugin-api`; never executed. A `// @ts-expect-error` line fails the
 * check when the error it guards disappears, so loosening `requirePlugin_` to accept any string
 * turns this file red.
 */
import { KeepTrackPlugin, type PluginApiMap, type PluginId } from '@keeptrack/plugin-api';

class TypeTestProvider extends KeepTrackPlugin {
  readonly id = 'TypeTestProvider';

  greet(): string {
    return 'hi';
  }
}

// A community plugin exposes itself exactly like this, through the public specifier.
declare module '@keeptrack/plugin-api' {
  interface PluginApiMap {
    TypeTestProvider: TypeTestProvider;
  }
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <_T extends true>(): void => {};

class TypeTestConsumer extends KeepTrackPlugin {
  readonly id = 'TypeTestConsumer';

  check(): void {
    // requirePlugin_ with an id from the augmented map returns the typed API.
    const provider = this.requirePlugin_('TypeTestProvider');

    assertType<Equal<typeof provider, TypeTestProvider>>();
    provider.greet();
    // @ts-expect-error a member the provider does not have is not on the returned type
    provider.notAMember();

    // optionalPlugin_ returns the same type or null. The `| null` half cannot be asserted here: the
    // program runs with strictNullChecks off (like the scaffolded plugin tsconfig), where `T | null` is `T`.
    // The declared return type is pinned by scripts/plugin/__tests__/public-api-contract.test.ts.
    const optional = this.optionalPlugin_('TypeTestProvider');

    assertType<Equal<typeof optional, TypeTestProvider>>();
    optional?.greet();

    // A built-in id from the first-party augmentations is typed through the same map.
    const satInfoBox = this.requirePlugin_('SatInfoBox');

    assertType<Equal<typeof satInfoBox, PluginApiMap['SatInfoBox']>>();

    // An id that is not in PluginApiMap is a type error for both lookups.
    // @ts-expect-error unknown plugin id
    this.requirePlugin_('NotARegisteredPlugin');
    // @ts-expect-error unknown plugin id
    this.optionalPlugin_('NotARegisteredPlugin');
  }
}

// The id union follows the augmentation.
assertType<Equal<'TypeTestProvider' extends PluginId ? true : false, true>>();
assertType<Equal<'NotARegisteredPlugin' extends PluginId ? true : false, false>>();

export { TypeTestConsumer };
