import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { CreateSat } from '@app/plugins/create-sat/create-sat';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/** Spy with a silent implementation and drop history left by earlier tests (the UI manager mock is shared). */
const quietSpy = <T extends object>(target: T, name: keyof T & string) => {
  const spy = vi.spyOn(target as never, name as never).mockImplementation((() => undefined) as never) as unknown as ReturnType<typeof vi.fn>;

  spy.mockClear();

  return spy;
};

describe('CreateSat advanced tools wiring', () => {
  let plugin: CreateSat;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const C = CreateSat as any;
  const input = (id: string) => getEl(`createSat-${id}`) as HTMLInputElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new CreateSat();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies the chosen orbit preset and redraws the preview', () => {
    const preview = vi.spyOn(plugin as never, 'updatePreview_').mockImplementation(() => undefined);
    const select = getEl('createSat-preset') as HTMLSelectElement;

    select.innerHTML = '<option value=""></option><option value="geo">geo</option>';
    select.value = 'geo';
    select.dispatchEvent(new Event('change'));

    expect(Number.parseFloat(input('meanmo').value)).toBeCloseTo(1.0027, 3);
    expect(preview).toHaveBeenCalled();
  });

  it('ignores the preset dropdown when it is reset to the empty choice', () => {
    const preview = vi.spyOn(plugin as never, 'updatePreview_').mockImplementation(() => undefined);
    const select = getEl('createSat-preset') as HTMLSelectElement;

    select.innerHTML = '<option value=""></option>';
    input('inc').value = 'keep';
    select.value = '';
    select.dispatchEvent(new Event('change'));

    expect(input('inc').value).toBe('keep');
    expect(preview).not.toHaveBeenCalled();
  });

  it('toasts a caution when clone is pressed with no satellite selected', () => {
    const toast = quietSpy(ServiceLocator.getUiManager(), 'toast');
    const preview = vi.spyOn(plugin as never, 'updatePreview_').mockImplementation(() => undefined);

    vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(undefined as never);
    getEl('createSat-clone')!.dispatchEvent(new Event('click'));

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][1]).toBe(ToastMsgType.caution);
    expect(toast.mock.calls[0][2]).toBe(true);
    expect(preview).not.toHaveBeenCalled();
  });

  it('toasts when the sun-synchronous helper has no valid mean motion, and writes an inclination when it has one', () => {
    const toast = quietSpy(ServiceLocator.getUiManager(), 'toast');
    const preview = vi.spyOn(plugin as never, 'updatePreview_').mockImplementation(() => undefined);

    input('meanmo').value = '';
    getEl('createSat-sso')!.dispatchEvent(new Event('click'));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][1]).toBe(ToastMsgType.caution);
    expect(preview).not.toHaveBeenCalled();

    input('meanmo').value = '14.8';
    input('ecen').value = '0001000';
    getEl('createSat-sso')!.dispatchEvent(new Event('click'));
    expect(input('inc').value).toMatch(/^\d{3}\.\d{4}$/u);
    expect(preview).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  describe('announceCreated_', () => {
    const request = (over: Record<string, unknown> = {}) => ({ params: { scc: '90001', name: 'TEST SAT' }, quiet: false, ...over });

    afterEach(() => {
      C.createdToastNote_ = '';
    });

    it('re-selects the created satellite only when it is the selected one', () => {
      const selectSat = vi.fn();
      const select = { selectedSat: 5, selectSat };

      mockSelection(select);
      quietSpy(ServiceLocator.getUiManager(), 'doSearch');
      quietSpy(ServiceLocator.getUiManager(), 'toast');

      C.announceCreated_(request(), 5);
      expect(selectSat).toHaveBeenCalledWith(5);

      selectSat.mockClear();
      C.announceCreated_(request(), 6);
      expect(selectSat).not.toHaveBeenCalled();
    });

    it('calls onSuccess and skips the search, toast and event for a quiet request', () => {
      const onSuccess = vi.fn();
      const doSearch = quietSpy(ServiceLocator.getUiManager(), 'doSearch');
      const toast = quietSpy(ServiceLocator.getUiManager(), 'toast');
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      emit.mockClear();

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(undefined as never);
      C.announceCreated_(request({ quiet: true, onSuccess }), 1);

      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(doSearch).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, 'CreateSat', expect.anything());
    });

    it('does not fail a quiet request that has no onSuccess', () => {
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(undefined as never);
      const doSearch = quietSpy(ServiceLocator.getUiManager(), 'doSearch');

      C.announceCreated_(request({ quiet: true }), 1);

      expect(doSearch).not.toHaveBeenCalled();
    });

    it('searches the new scc, toasts the created text with the name and scc, and emits the action event', () => {
      const doSearch = quietSpy(ServiceLocator.getUiManager(), 'doSearch');
      const toast = quietSpy(ServiceLocator.getUiManager(), 'toast');
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      emit.mockClear();

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(undefined as never);
      C.announceCreated_(request(), 9);

      expect(doSearch).toHaveBeenCalledWith('90001');
      const [text, type, persist] = toast.mock.calls[0];

      expect(text).toContain('TEST SAT');
      expect(text).toContain('90001');
      expect(type).toBe(ToastMsgType.normal);
      expect(persist).toBe(true);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, 'CreateSat', { satId: 9 });
    });

    it('appends the toast note after a full stop, without doubling an existing one', () => {
      const toast = quietSpy(ServiceLocator.getUiManager(), 'toast');

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(undefined as never);
      quietSpy(ServiceLocator.getUiManager(), 'doSearch');

      C.announceCreated_(request(), 1);
      const plain = toast.mock.calls[0][0] as string;

      C.createdToastNote_ = 'NOTE';
      C.announceCreated_(request(), 1);
      const noted = toast.mock.calls[1][0] as string;
      const stop = /[.!。]$/u.test(plain) ? '' : '.';

      expect(noted).toBe(`${plain}${stop} NOTE`);
    });
  });
});
