import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getLanguage, onLanguageChange, setLanguage } from '@app/plugin-api/language';
import i18next from 'i18next';
import { vi } from 'vitest';

describe('plugin API language view', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await i18next.changeLanguage('en');
  });

  it('getLanguage returns the active language and never an empty string', () => {
    expect(getLanguage()).toBe(i18next.language || 'en');
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('');
    expect(getLanguage()).toBe('en');
  });

  it('setLanguage switches, notifies listeners and emits languageChanged; dispose stops the listener', async () => {
    const listener = vi.fn();
    const emitted = vi.fn();
    const handle = onLanguageChange(listener);

    EventBus.getInstance().on(EventBusEvent.languageChanged, emitted);
    await setLanguage('fr');

    expect(getLanguage()).toBe('fr');
    expect(listener).toHaveBeenCalledWith('fr');
    expect(emitted).toHaveBeenCalledWith('fr');

    handle.dispose();
    await setLanguage('en');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('setLanguage rejects an unsupported code without switching', async () => {
    await expect(setLanguage('xx')).rejects.toThrow(RangeError);
    expect(getLanguage()).toBe('en');
  });
});
