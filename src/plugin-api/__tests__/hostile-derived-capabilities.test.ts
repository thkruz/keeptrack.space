/**
 * Hostile-plugin tests, topic: the capabilities the host derives from a plugin (scenarioState, commandPalette,
 * settingsContributions, statusBarItems). A login-gated plugin whose gate is closed offers nothing through them (palette rows only prompt for sign-in); what
 * is offered is an owned frozen copy; scenario input is validated and cloned.
 */

import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { markCommunityPlugin } from '@app/engine/plugins/plugin-access';
import { getCapability } from '@keeptrack/plugin-api';
import { setLoginGateBypass } from '@keeptrack/plugin-api/internal';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const run = vi.fn();
const restored = vi.fn();
const opened = vi.fn();
const writes = vi.fn();

class Gated extends KeepTrackPlugin {
  readonly id = 'GatedDerivedPlugin';
  dependencies_: string[] = [];
  scenarioKeys = ['gated'];
  captureScenario = () => ({ secret: 'pro-state', nested: { n: 1 } });
  restoreScenario = (state: object, warnings: string[]) => {
    restored(state);
    warnings.push('restored');
  };
  getCommandPaletteCommands = () =>
    [
      { id: 'gated-cmd', label: 'Gated', callback: run },
      { id: 'open-cmd', label: 'Open to all', runsSignedOut: true, callback: opened },
      { id: 'busy-cmd', label: 'Needs a selection', callback: run, isAvailable: () => false },
      {
        id: 'throws-cmd',
        label: 'Throwing check',
        callback: run,
        isAvailable: () => {
          throw new Error('hostile');
        },
      },
      { id: 'ready-cmd', label: 'Ready action', callback: run, isAvailable: () => true },
    ] as never;
  getSettingsContribution = () => ({ id: 'gated-setting', get: () => 1, set: (v: unknown) => writes(v), nested: { list: [1] } }) as never;
  getStatusBarItems = () => [{ id: 'gated-item', label: 'x' }] as never;
}

describe('hostile plugin: derived capabilities', () => {
  let plugin: Gated;

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    setLoginGateBypass(false);
    vi.clearAllMocks();
    plugin = new Gated();
    setLoginRequiredForTest(plugin, true);
    PluginRegistry.addPlugin(plugin);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setLoginGateBypass(false);
  });

  it('gate closed: command palette lists the row but running it only prompts for sign-in', () => {
    const commands = getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands();
    const gate = vi.spyOn(plugin, 'enforceLoginGate').mockReturnValue(false);

    expect(commands.map((command) => command.label)).toEqual(['Gated', 'Open to all', 'Needs a selection', 'Throwing check', 'Ready action']);
    commands[0].callback();
    expect(gate).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('gate closed: a row the plugin reports unavailable stays unavailable, so the palette does not list it to a signed-out user', () => {
    const commands = getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands();
    vi.spyOn(plugin, 'enforceLoginGate').mockReturnValue(false);
    const visible = commands.filter((command) => !command.isAvailable || command.isAvailable()).map((command) => command.label);

    expect(visible).toEqual(['Gated', 'Open to all', 'Ready action']);
    for (const command of commands) {
      command.callback();
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("gate closed: a first-party row marked runsSignedOut runs its own callback, a community plugin's does not", () => {
    const gate = vi.spyOn(plugin, 'enforceLoginGate').mockReturnValue(false);

    getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands()[1].callback();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(gate).not.toHaveBeenCalled();
    markCommunityPlugin(plugin);
    getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands()[1].callback();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('gate closed: settings contributions and status items are empty', () => {
    expect(getCapability('settingsContributions', 'GatedDerivedPlugin')?.getContributions()).toEqual([]);
    expect(getCapability('statusBarItems', 'GatedDerivedPlugin')?.getItems()).toEqual([]);
  });

  it("gate closed: a first-party section marked runsSignedOut stays, with working controls; a community plugin's does not", () => {
    plugin.getSettingsContribution = () => ({ id: 'open-setting', runsSignedOut: true, get: () => 1, set: (v: unknown) => writes(v) }) as never;
    const cap = getCapability('settingsContributions', 'GatedDerivedPlugin')!;
    const [section] = cap.getContributions() as unknown as { set(v: unknown): void }[];

    section.set(3);
    expect(writes).toHaveBeenCalledWith(3);
    markCommunityPlugin(plugin);
    expect(cap.getContributions()).toEqual([]);
  });

  it('gate closed: scenario capture is empty and restore does not reach the plugin, and says so', () => {
    const cap = getCapability('scenarioState', 'GatedDerivedPlugin')!;
    const warnings: string[] = [];

    expect(cap.capture()).toEqual({});
    cap.restore({ secret: 'x' }, warnings);
    expect(restored).not.toHaveBeenCalled();
    expect(warnings).toHaveLength(1);
  });

  it('a command taken while the gate was open does nothing after the gate closes', () => {
    setLoginGateBypass(true);
    const cmd = getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands()[0];

    cmd.callback();
    expect(run).toHaveBeenCalledTimes(1);
    setLoginGateBypass(false);
    cmd.callback();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('gate open: commands and contributions are frozen copies, not the plugin objects', () => {
    setLoginGateBypass(true);
    const cmd = getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands()[0];

    expect(Object.isFrozen(cmd)).toBe(true);
    expect(() => {
      (cmd as { label: string }).label = 'changed';
    }).toThrow(TypeError);
    expect(plugin.getCommandPaletteCommands()[0].label).toBe('Gated');
    const contribution = getCapability('settingsContributions', 'GatedDerivedPlugin')!.getContributions()[0] as unknown as { nested: { list: number[] }; set(v: unknown): void };

    expect(() => contribution.nested.list.push(2)).toThrow(TypeError);
    contribution.set(5);
    expect(writes).toHaveBeenCalledWith(5);
    setLoginGateBypass(false);
    contribution.set(6);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('gate open: scenario capture is a clone and restore receives a clone, with warnings routed back', () => {
    setLoginGateBypass(true);
    const cap = getCapability('scenarioState', 'GatedDerivedPlugin')!;
    const captured = cap.capture() as { nested: { n: number } };

    captured.nested.n = 99;
    expect((cap.capture() as { nested: { n: number } }).nested.n).toBe(1);
    const input = { a: { b: 1 } };
    const warnings: string[] = [];

    cap.restore(input, warnings);
    expect(restored).toHaveBeenCalledTimes(1);
    expect(restored.mock.calls[0][0]).toEqual(input);
    expect(restored.mock.calls[0][0]).not.toBe(input);
    expect(warnings).toEqual(['restored']);
  });

  it('scenario restore rejects state that is not a plain object and a warnings argument that is not an array', () => {
    setLoginGateBypass(true);
    const cap = getCapability('scenarioState', 'GatedDerivedPlugin')!;

    for (const bad of [null, 'x', 5, [1], new Date(), new Map()]) {
      cap.restore(bad as never, []);
    }
    cap.restore({}, 'nope' as never);
    expect(restored).not.toHaveBeenCalled();
  });

  it('a plugin that throws while restoring turns into a warning, not an exception', () => {
    setLoginGateBypass(true);
    plugin.restoreScenario = () => {
      throw new Error('boom');
    };
    const warnings: string[] = [];

    expect(() => getCapability('scenarioState', 'GatedDerivedPlugin')!.restore({}, warnings)).not.toThrow();
    expect(warnings).toHaveLength(1);
  });

  it('an ungated plugin offers its commands without sign-in', () => {
    setLoginRequiredForTest(plugin, false);
    expect(getCapability('commandPalette', 'GatedDerivedPlugin')!.getCommands()).toHaveLength(5);
  });
});
