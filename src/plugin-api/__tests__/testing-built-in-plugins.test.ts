import { readFileSync } from 'node:fs';
import { isPluginLoaded } from '@keeptrack/plugin-api';
import { getFirstPartyPlugin } from '@keeptrack/plugin-api/internal';
import { builtInPlugin, setupStandardEnvironment, type TestableBuiltInPluginId } from '@keeptrack/plugin-api/testing';

/**
 * The testing entry looks built-in plugins up by id. It must never name a plugin class itself, so that the published
 * signature of `builtInPlugin` and the facade's import graph stay free of plugin implementations.
 */
describe('@keeptrack/plugin-api/testing builtInPlugin', () => {
  it('imports no plugin module, at runtime or as a type', () => {
    const source = readFileSync('src/plugin-api/testing.ts', 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/gu)].map((m) => m[1]);

    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((s) => /(?:^@app\/plugins(?:-pro|-external)?\/|^\.\.\/plugins|^@plugins-)/u.test(s))).toEqual([]);
  });

  it.each<TestableBuiltInPluginId>(['SelectSatManager', 'WatchlistPlugin'])('%s: returns the class registered under that id', (id) => {
    setupStandardEnvironment(id === 'SelectSatManager' ? [builtInPlugin(id)] : [builtInPlugin('SelectSatManager'), builtInPlugin(id)]);

    expect(getFirstPartyPlugin(id)?.id).toBe(id);
    expect(isPluginLoaded(id)).toBe(true);
  });

  it('leaves a plugin out when its id is not passed: isPluginLoaded is false', () => {
    setupStandardEnvironment([builtInPlugin('SelectSatManager')]);

    expect(getFirstPartyPlugin('WatchlistPlugin')).toBeUndefined();
    expect(isPluginLoaded('WatchlistPlugin')).toBe(false);
  });

  it('throws a RangeError for an id outside TestableBuiltInPluginId', () => {
    expect(() => builtInPlugin('NoSuchPlugin' as TestableBuiltInPluginId)).toThrow(RangeError);
  });
});
