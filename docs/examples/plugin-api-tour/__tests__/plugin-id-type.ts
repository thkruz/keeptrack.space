import { KeepTrackPlugin } from '@keeptrack/plugin-api';

/**
 * Type-only check, compiled by scripts/plugin/__tests__/facade-declaration-compile.test.ts: against the public
 * declarations a plugin id is a plain string, never `never`, so a community plugin can pass its own id string.
 */
abstract class IdTypeProbe extends KeepTrackPlugin {
  protected lookUp_(id: string): unknown {
    return this.optionalPlugin_(id);
  }
}

type IsNever<T> = [T] extends [never] ? true : false;
type PluginIdParam = Parameters<IdTypeProbe['lookUp_']>[0];

export const pluginIdIsNotNever: IsNever<PluginIdParam> extends false ? true : never = true;
export type { IdTypeProbe };
