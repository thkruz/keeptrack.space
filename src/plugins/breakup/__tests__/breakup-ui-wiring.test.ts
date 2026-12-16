/* eslint-disable dot-notation */
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { Breakup } from '@app/plugins/breakup/breakup';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setValue = (id: string, value: string) => {
  el<HTMLInputElement>(id).value = value;
};

describe('Breakup menu wiring and dispersion UI', () => {
  let plugin: Breakup;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new Breakup();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('uiManagerFinal_ listeners', () => {
    it('prevents the default form submit and runs onSubmit_ through the loading overlay', async () => {
      const submit = vi.spyOn(plugin as never, 'onSubmit_').mockImplementation(() => undefined);
      const event = new Event('submit', { cancelable: true });

      el('breakup').dispatchEvent(event);
      await vi.runAllTimersAsync();

      expect(event.defaultPrevented).toBe(true);
      expect(submit).toHaveBeenCalledTimes(1);
    });

    it('runs clearBreakup_ when the clear button is clicked', async () => {
      const clear = vi.spyOn(plugin as never, 'clearBreakup_').mockImplementation(() => undefined);

      el('breakup-clear-btn').dispatchEvent(new Event('click'));
      await vi.runAllTimersAsync();

      expect(clear).toHaveBeenCalledTimes(1);
    });

    it('applies the chosen preset when the event type changes', () => {
      const apply = vi.spyOn(plugin as never, 'applyPreset_').mockImplementation(() => undefined);

      el<HTMLSelectElement>('hc-event-preset').value = 'venting';
      el('hc-event-preset').dispatchEvent(new Event('change'));

      expect(apply).toHaveBeenCalledWith('venting');
    });

    it.each([
      ['hc-dv-frame', 'change'],
      ['hc-dv-model', 'change'],
      ['hc-dv-radial', 'input'],
      ['hc-dv-intrack', 'input'],
      ['hc-dv-crosstrack', 'input'],
      ['hc-dv-mean', 'input'],
      ['hc-dv-cap', 'input'],
    ])('treats %s %s as a dispersion edit', (id, type) => {
      const edited = vi.spyOn(plugin as never, 'onDispersionEdited_').mockImplementation(() => undefined);

      el(id).dispatchEvent(new Event(type));

      expect(edited).toHaveBeenCalledTimes(1);
    });

    it('shows the Clear button only once a breakup exists', () => {
      expect(el('breakup-clear-btn').style.display).toBe('none');

      (plugin as never as { lastBreakup_: unknown }).lastBreakup_ = { pieceIds: [1] };
      plugin['updateClearButton_']();

      expect(el('breakup-clear-btn').style.display).toBe('flex');
    });
  });

  describe('onDispersionEdited_', () => {
    it('keeps the preset while the inputs still match it', () => {
      el<HTMLSelectElement>('hc-event-preset').value = 'explosion';
      plugin['onDispersionEdited_']();

      expect(el<HTMLSelectElement>('hc-event-preset').value).toBe('explosion');
    });

    it('drops to custom when a delta-V input no longer matches the preset', () => {
      el<HTMLSelectElement>('hc-event-preset').value = 'explosion';
      setValue('hc-dv-radial', '99');
      plugin['onDispersionEdited_']();

      expect(el<HTMLSelectElement>('hc-event-preset').value).toBe('custom');
    });

    it('drops to custom when the model leaves the default', () => {
      el<HTMLSelectElement>('hc-event-preset').value = 'explosion';
      el<HTMLSelectElement>('hc-dv-model').value = 'uniform';
      plugin['onDispersionEdited_']();

      expect(el<HTMLSelectElement>('hc-event-preset').value).toBe('custom');
    });

    it('leaves the custom selection alone', () => {
      el<HTMLSelectElement>('hc-event-preset').value = 'custom';
      setValue('hc-dv-radial', '5');
      plugin['onDispersionEdited_']();

      expect(el<HTMLSelectElement>('hc-event-preset').value).toBe('custom');
    });

    it('still refreshes the dispersion UI when the preset control is missing', () => {
      el('hc-event-preset').remove();
      const refresh = vi.spyOn(plugin as never, 'updateDispersionUi_').mockImplementation(() => undefined);

      plugin['onDispersionEdited_']();

      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateStatsReadout_ via updateDispersionUi_', () => {
    const stats = () => el('hc-dv-stats').innerHTML;
    const lineCount = () => stats().split('<br>').length;

    it('does nothing without a stats element', () => {
      el('hc-dv-stats').remove();

      expect(() => plugin['updateDispersionUi_']()).not.toThrow();
      expect(document.getElementById('hc-dv-stats')).toBeNull();
    });

    it('shows the mean, RMS and P99 speeds for the default gaussian model', () => {
      plugin['updateDispersionUi_']();

      expect(stats()).toMatch(/<strong>\d+\.\d m\/s<\/strong>/u);
      expect(stats()).toContain('RMS speed');
      expect(lineCount()).toBe(2);
    });

    it('adds the derived sigma line for the maxwellian model and swaps the axis/mean rows', () => {
      el<HTMLSelectElement>('hc-dv-model').value = 'maxwellian';
      setValue('hc-dv-mean', '80');
      plugin['updateDispersionUi_']();

      expect(lineCount()).toBe(3);
      expect(el('hc-dv-axes').style.display).toBe('none');
      expect(el('hc-dv-mean-row').style.display).toBe('');
    });

    it('adds a cap-rejection line when a speed cap is set', () => {
      setValue('hc-dv-cap', '100');
      plugin['updateDispersionUi_']();

      expect(lineCount()).toBe(3);
      expect(stats()).not.toContain('breakup-dv-warning');
    });

    it('warns when the cap is so low almost every draw is rejected', () => {
      setValue('hc-dv-cap', '1');
      plugin['updateDispersionUi_']();

      expect(lineCount()).toBe(4);
      expect(stats()).toContain('breakup-dv-warning');
    });
  });
});

describe('Breakup uiManagerFinal_ with a missing menu', () => {
  it('skips every listener whose element is absent and still refreshes the dispersion UI', () => {
    setupStandardEnvironment([SelectSatManager]);
    const plugin = new Breakup();

    websiteInit(plugin);
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
    const restore = vi.spyOn(plugin as never, 'restoreInputs_').mockImplementation(() => undefined);
    const dispersion = vi.spyOn(plugin as never, 'updateDispersionUi_').mockImplementation(() => undefined);
    const clearBtn = vi.spyOn(plugin as never, 'updateClearButton_').mockImplementation(() => undefined);

    document.body.innerHTML = '';
    plugin['uiManagerFinal_']();

    expect(restore).toHaveBeenCalledTimes(1);
    expect(dispersion).toHaveBeenCalledTimes(1);
    expect(clearBtn).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
