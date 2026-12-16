import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PluginManagerPlugin } from '@app/plugins/plugin-manager/plugin-manager';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

describe('PluginManagerPlugin menu listeners', () => {
  let plugin: PluginManagerPlugin;
  const p = (): AnyPlugin => plugin;

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.plugins.PluginManagerPlugin = { enabled: true };
    plugin = new PluginManagerPlugin();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('a toggle change reports its config key and checked state', () => {
    const onToggle = vi.spyOn(p(), 'onToggle_').mockImplementation(() => undefined);
    const input = document.querySelector<HTMLInputElement>('#plugin-manager-menu input[data-config-key]')!;

    input.checked = !input.checked;
    input.dispatchEvent(new Event('change'));

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(input.dataset.configKey, input.checked);
  });

  it('a toggle without a config key reports an empty key', () => {
    const onToggle = vi.spyOn(p(), 'onToggle_').mockImplementation(() => undefined);
    const input = document.querySelector<HTMLInputElement>('#plugin-manager-menu input[data-config-key]')!;

    delete input.dataset.configKey;
    input.dispatchEvent(new Event('change'));

    expect(onToggle).toHaveBeenCalledWith('', input.checked);
  });

  it('the reload button reloads the page', () => {
    const reload = vi.fn();

    vi.stubGlobal('location', { reload });
    document.getElementById(PluginManagerPlugin.RELOAD_BTN_ID)!.click();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('the install copy button copies the install command', () => {
    const copy = vi.spyOn(p(), 'copyInstallCommand_').mockImplementation(() => undefined);

    document.getElementById(PluginManagerPlugin.INSTALL_COPY_ID)!.click();

    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('typing in the search box filters the rows by the typed text', () => {
    const filter = vi.spyOn(p(), 'filterRows_').mockImplementation(() => undefined);
    const search = document.getElementById(PluginManagerPlugin.SEARCH_ID) as HTMLInputElement;

    search.value = 'abc';
    search.dispatchEvent(new Event('input'));

    expect(filter).toHaveBeenCalledWith('abc');
  });

  it('clicking a tab switches to it and cancels the link navigation', () => {
    const switchTab = vi.spyOn(p(), 'switchTab_').mockImplementation(() => undefined);
    const tab = document.querySelector<HTMLElement>('#plugin-manager-menu [data-pm-tab="develop"]')!;
    const evt = new MouseEvent('click', { cancelable: true, bubbles: true });

    tab.dispatchEvent(evt);

    expect(switchTab).toHaveBeenCalledWith('develop');
    expect(evt.defaultPrevented).toBe(true);
  });

  it('a copy button copies its own command', () => {
    const copy = vi.spyOn(p(), 'copyCommand_').mockImplementation(() => undefined);
    const btn = document.querySelector<HTMLElement>('#plugin-manager-menu .pm-copy-btn')!;

    btn.click();

    expect(copy).toHaveBeenCalledWith(btn.dataset.copy);
  });
});
