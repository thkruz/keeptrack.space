import { GamepadPlugin } from '@app/plugins/gamepad/gamepad';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('GamepadPlugin.vibrate', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('does nothing without a controller', () => {
    const plugin = new GamepadPlugin();

    expect(plugin.currentController).toBeNull();
    expect(() => plugin.vibrate()).not.toThrow();
  });

  it('plays a 300 ms dual-rumble by default', () => {
    const plugin = new GamepadPlugin();
    const playEffect = vi.fn();

    plugin.currentController = { vibrationActuator: { playEffect } } as unknown as Gamepad;
    plugin.vibrate();

    expect(playEffect).toHaveBeenCalledWith('dual-rumble', { duration: 300, strongMagnitude: 1.0, weakMagnitude: 1.0, startDelay: 0 });
  });

  it('uses the requested duration', () => {
    const plugin = new GamepadPlugin();
    const playEffect = vi.fn();

    plugin.currentController = { vibrationActuator: { playEffect } } as unknown as Gamepad;
    plugin.vibrate(50);

    expect(playEffect.mock.calls[0][1].duration).toBe(50);
  });
});
