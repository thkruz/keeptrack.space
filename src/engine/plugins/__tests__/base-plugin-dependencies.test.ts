import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { afterEach, describe, expect, it } from 'vitest';

class Provider extends KeepTrackPlugin {
  readonly id = 'DepTestProvider';
  greet(): string {
    return 'hi';
  }
}

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    DepTestProvider: Provider;
    DepTestMissing: Provider;
  }
}

class Consumer extends KeepTrackPlugin {
  readonly id = 'DepTestConsumer';

  constructor(required: string[], optional: string[]) {
    super();
    this.dependencies_ = required;
    this.optionalDependencies_ = optional;
  }

  required(): string {
    return this.requirePlugin_('DepTestProvider').greet();
  }

  requiredMissing(): Provider {
    return this.requirePlugin_('DepTestMissing');
  }

  optional(): string | null {
    return this.optionalPlugin_('DepTestProvider')?.greet() ?? null;
  }
}

describe('KeepTrackPlugin plugin dependencies', () => {
  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
  });

  it('requirePlugin_ returns a declared, loaded plugin', () => {
    PluginRegistry.addPlugin(new Provider());
    expect(new Consumer(['DepTestProvider'], []).required()).toBe('hi');
  });

  it('requirePlugin_ throws when the id is not declared', () => {
    PluginRegistry.addPlugin(new Provider());
    expect(() => new Consumer([], ['DepTestProvider']).required()).toThrow(/without listing it in dependencies_/u);
  });

  it('requirePlugin_ throws when a declared plugin is not loaded', () => {
    expect(() => new Consumer(['DepTestMissing'], []).requiredMissing()).toThrow(/requires DepTestMissing, which is not loaded/u);
  });

  it('optionalPlugin_ returns null when the plugin is absent', () => {
    expect(new Consumer([], ['DepTestProvider']).optional()).toBeNull();
  });

  it('optionalPlugin_ finds the plugin at use time, after it loads', () => {
    const consumer = new Consumer([], ['DepTestProvider']);

    expect(consumer.optional()).toBeNull();
    PluginRegistry.addPlugin(new Provider());
    expect(consumer.optional()).toBe('hi');
  });

  it('optionalPlugin_ accepts a required dependency', () => {
    PluginRegistry.addPlugin(new Provider());
    expect(new Consumer(['DepTestProvider'], []).optional()).toBe('hi');
  });

  it('optionalPlugin_ throws when the id is not declared', () => {
    expect(() => new Consumer([], []).optional()).toThrow(/without listing it in optionalDependencies_/u);
  });
});
