/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { Calculator } from '@app/plugins/calculator/calculator';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyPlugin = () => plugin as any;
let plugin: Calculator;

describe('Calculator DOM listeners and settings restore', () => {
  const build = () => {
    KeepTrack.getInstance().containerRoot.innerHTML = '';
    setupStandardEnvironment([SelectSatManager]);
    plugin = new Calculator();
    websiteInit(plugin);
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
  };

  beforeEach(() => {
    localStorage.clear();
    build();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('output format change stores the format, re-renders only when results exist, and persists', () => {
    const render = vi.spyOn(anyPlugin(), 'renderOutputs_').mockImplementation(() => undefined);
    const persist = vi.spyOn(anyPlugin(), 'persistSettings_').mockImplementation(() => undefined);
    const sel = getEl('calc-output-format') as HTMLSelectElement;

    sel.value = 'sci';
    sel.dispatchEvent(new Event('change'));
    expect(plugin['outputFormat_']).toBe('sci');
    expect(render).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(1);

    plugin['lastOutputs_'] = {} as never;
    sel.dispatchEvent(new Event('change'));
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('show-velocity toggle shows and hides the velocity fields', () => {
    const box = getEl('calc-show-velocity') as HTMLInputElement;
    const fields = getEl('calc-velocity-fields') as HTMLElement;

    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(fields.style.display).toBe('block');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(fields.style.display).toBe('none');
  });

  it('clicking an output value copies its text, but not an empty dash or blank area', () => {
    const copy = vi.spyOn(anyPlugin(), 'copyText_').mockImplementation(() => undefined);
    const sections = getEl('calc-output-sections')!;
    const span = document.createElement('span');

    span.className = 'calc-output-value';
    span.textContent = ' 12.5 ';
    sections.appendChild(span);
    span.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(copy).toHaveBeenCalledWith('12.5');

    span.textContent = '-';
    span.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    sections.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('copy, draw-line and load buttons call their handlers', () => {
    const copy = vi.spyOn(anyPlugin(), 'copyResults_').mockImplementation(() => undefined);
    const draw = vi.spyOn(anyPlugin(), 'drawLine_').mockImplementation(() => undefined);
    const load = vi.spyOn(anyPlugin(), 'loadSelectedSatellite_').mockImplementation(() => undefined);

    getEl('calc-copy-btn')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    getEl('calc-draw-line-btn')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    getEl('calc-load-sat-btn')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(copy).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  describe('restoreSettings_', () => {
    it('applies a stored frame, format, velocity flag and pending values', () => {
      localStorage.setItem(StorageKey.CALCULATOR_SETTINGS, JSON.stringify({ inputFrame: 'LLA', outputFormat: 'sci', showVelocity: true, values: { lat: '5' } }));

      plugin['restoreSettings_']();

      expect(plugin['currentInputFrame_']).toBe('LLA');
      expect(plugin['outputFormat_']).toBe('sci');
      expect(plugin['showVelocity_']).toBe(true);
      expect((getEl('calc-input-frame') as HTMLSelectElement).value).toBe('LLA');
      expect((getEl('calc-output-format') as HTMLSelectElement).value).toBe('sci');
      expect((getEl('calc-show-velocity') as HTMLInputElement).checked).toBe(true);
      expect(plugin['pendingRestoreValues_']).toStrictEqual({ lat: '5' });
    });

    it('defaults showVelocity to false and values to null when absent', () => {
      localStorage.setItem(StorageKey.CALCULATOR_SETTINGS, JSON.stringify({ inputFrame: 'ITRF', outputFormat: '4' }));
      plugin['showVelocity_'] = true;

      plugin['restoreSettings_']();

      expect(plugin['showVelocity_']).toBe(false);
      expect(plugin['pendingRestoreValues_']).toBeNull();
    });

    it('ignores corrupt JSON and unknown frames', () => {
      plugin['currentInputFrame_'] = 'J2000' as never;
      localStorage.setItem(StorageKey.CALCULATOR_SETTINGS, '{not json');
      plugin['restoreSettings_']();
      expect(plugin['currentInputFrame_']).toBe('J2000');

      localStorage.setItem(StorageKey.CALCULATOR_SETTINGS, JSON.stringify({ inputFrame: 'BOGUS', outputFormat: 'sci' }));
      plugin['restoreSettings_']();
      expect(plugin['currentInputFrame_']).toBe('J2000');
      expect(plugin['outputFormat_']).not.toBe('sci');
    });

    it('does nothing when nothing is stored', () => {
      plugin['currentInputFrame_'] = 'J2000' as never;
      plugin['restoreSettings_']();
      expect(plugin['currentInputFrame_']).toBe('J2000');
    });
  });
});
