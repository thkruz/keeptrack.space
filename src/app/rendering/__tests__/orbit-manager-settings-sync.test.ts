import { OrbitManager } from '@app/app/rendering/orbit-manager';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SettingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

interface Shortcut {
  key: string;
  callback: () => void;
}

describe('OrbitManager orbit shortcuts and the settings menu', () => {
  let shortcuts: Shortcut[] = [];

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    shortcuts = [];
    vi.spyOn(KeyboardComponent.prototype, 'init').mockImplementation(function (this: KeyboardComponent) {
      shortcuts = (this as unknown as { shortcuts_: Shortcut[] }).shortcuts_;
    });
    vi.spyOn(SettingsManager, 'preserveSettings').mockImplementation(() => undefined);
    const om = new OrbitManager();

    (om as unknown as { registerShortcuts_: () => void }).registerShortcuts_();
  });

  afterEach(() => vi.restoreAllMocks());

  it('Shift+L asks the settings menu to refresh through the event bus', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    shortcuts.find((s) => s.key === 'L')!.callback();

    expect(emit).toHaveBeenCalledWith(EventBusEvent.settingsMenuRefresh);
  });

  it('Shift+L does not throw when no settings menu is loaded', () => {
    expect(() => shortcuts.find((s) => s.key === 'L')!.callback()).not.toThrow();
  });
});
