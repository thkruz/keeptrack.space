import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PluginManager } from '@app/plugins/plugins';
import { vi } from 'vitest';

const PM = PluginManager as unknown as {
  selectEnabledDescriptors_(...args: unknown[]): unknown[];
  initResolvedPlugins_(...args: unknown[]): void;
};

describe('PluginManager.loadPlugins', () => {
  const originalRelease = Object.getOwnPropertyDescriptor(process, 'release')!;

  // isThisNode() reads process.release.name; a module mock does not reach the already-evaluated plugins module.
  const pretendBrowser = () => Object.defineProperty(process, 'release', { value: { name: '' }, configurable: true });

  beforeEach(() => {
    pretendBrowser();
  });

  afterEach(() => {
    Object.defineProperty(process, 'release', originalRelease);
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty('--nav-bar-height');
  });

  it('returns before selecting anything when running under node', async () => {
    Object.defineProperty(process, 'release', originalRelease);
    const select = vi.spyOn(PM, 'selectEnabledDescriptors_');

    await new PluginManager().loadPlugins({} as never);

    expect(select).not.toHaveBeenCalled();
  });

  it('selects, inits, zeroes the nav bar height without TopMenu and emits loadSettings', async () => {
    const select = vi.spyOn(PM, 'selectEnabledDescriptors_').mockReturnValue([]);
    const init = vi.spyOn(PM, 'initResolvedPlugins_').mockImplementation(() => undefined);
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');
    const on = vi.spyOn(EventBus.getInstance(), 'on');

    await new PluginManager().loadPlugins({} as never);

    expect(select).toHaveBeenCalledWith({});
    expect(init).toHaveBeenCalledWith([], []);
    expect(document.documentElement.style.getPropertyValue('--nav-bar-height')).toBe('0px');
    expect(emit).toHaveBeenCalledWith(EventBusEvent.loadSettings);
    expect(on.mock.calls.some((c) => c[0] === EventBusEvent.uiManagerFinal)).toBe(true);
  });

  it('leaves the nav bar height alone when TopMenu is configured', async () => {
    const select = vi.spyOn(PM, 'selectEnabledDescriptors_').mockReturnValue([]);
    vi.spyOn(PM, 'initResolvedPlugins_').mockImplementation(() => undefined);

    await new PluginManager().loadPlugins({ TopMenu: { enabled: true } } as never);

    expect(select).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--nav-bar-height')).toBe('');
  });

  it('reports a stopped-early info when selection throws', async () => {
    vi.spyOn(PM, 'selectEnabledDescriptors_').mockImplementation(() => {
      throw new Error('manifest broke');
    });
    const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

    await new PluginManager().loadPlugins({} as never);

    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][0]).toContain('manifest broke');
  });
});
