/* eslint-disable dot-notation */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { Calculator } from '@app/plugins/calculator/calculator';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const setFrame = (frame: string) => {
  const sel = getEl('calc-input-frame') as HTMLSelectElement;

  sel.value = frame;
  sel.dispatchEvent(new Event('change'));
};
const input = (id: string) => getEl(`calc-in-${id}`) as HTMLInputElement;
const click = (id: string) => getEl(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('Calculator load, copy and restore', () => {
  let plugin: Calculator;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    KeepTrack.getInstance().containerRoot.innerHTML = '';
    localStorage.clear();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new Calculator();
    websiteInit(plugin);
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const selectDefaultSat = () => {
    PluginRegistry.getPlugin(SelectSatManager)!.selectedSat = 0;
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(defaultSat);
  };

  const mockClipboard = (writeText: ReturnType<typeof vi.fn>) => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  };

  describe('populateInputFieldsFromJ2000_ via Load Selected Satellite', () => {
    it.each([
      ['LLA', ['lat', 'lon', 'alt']],
      ['RaDec', ['ra', 'dec', 'range']],
      ['Classical', ['sma', 'ecc', 'inc', 'raan', 'argpe', 'nu']],
    ])('fills every %s input field with a 4-decimal value', (frame, ids) => {
      selectDefaultSat();
      setFrame(frame);
      for (const id of ids) {
        input(id).value = '';
      }

      click('calc-load-sat-btn');

      for (const id of ids) {
        expect(input(id).value).toMatch(/^-?\d+\.\d{4}$/u);
      }
      expect(warn).not.toHaveBeenCalled();
    });

    it('surfaces the velocity fields for a Cartesian frame', () => {
      selectDefaultSat();
      click('calc-load-sat-btn');

      expect(plugin['showVelocity_']).toBe(true);
      expect(input('vy').value).toMatch(/^-?\d+\.\d{4}$/u);
    });

    it('does not enable velocity for a non-Cartesian frame', () => {
      selectDefaultSat();
      setFrame('LLA');
      click('calc-load-sat-btn');

      expect(plugin['showVelocity_']).toBe(false);
    });

    it('fills RAE inputs when a sensor is selected', () => {
      selectDefaultSat();
      setFrame('RAE');
      click('calc-load-sat-btn');

      expect(input('r').value).toMatch(/^-?\d+\.\d{4}$/u);
      expect(warn).not.toHaveBeenCalled();
    });

    it('warns instead of filling RAE when there is no sensor', () => {
      selectDefaultSat();
      ServiceLocator.getSensorManager().currentSensors = [];
      setFrame('RAE');
      input('r').value = '1';
      click('calc-load-sat-btn');

      expect(warn).toHaveBeenCalledTimes(1);
      expect(input('r').value).toBe('1');
    });

    it('warns when the selected object is not a satellite', () => {
      PluginRegistry.getPlugin(SelectSatManager)!.selectedSat = 0;
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue({ isSatellite: () => false } as never);
      click('calc-load-sat-btn');

      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('warns when the satellite cannot be propagated', () => {
      selectDefaultSat();
      vi.spyOn(defaultSat, 'eci').mockReturnValue(null as never);
      click('calc-load-sat-btn');

      expect(warn).toHaveBeenCalledTimes(1);
      expect(getEl('calc-out-itrf-x')!.textContent).toBe('-');
    });
  });

  describe('copyResults_', () => {
    const clip = (writeText: ReturnType<typeof vi.fn>) => writeText.mock.calls[0][0] as string;

    it('does nothing before a conversion has run', () => {
      const writeText = vi.fn().mockResolvedValue(undefined);

      mockClipboard(writeText);
      click('calc-copy-btn');

      expect(writeText).not.toHaveBeenCalled();
    });

    it('copies every frame line including RAE with the sensor name and Classical elements', () => {
      const writeText = vi.fn().mockResolvedValue(undefined);

      mockClipboard(writeText);
      const velCheck = getEl('calc-show-velocity') as HTMLInputElement;

      velCheck.checked = true;
      velCheck.dispatchEvent(new Event('change'));
      for (const [id, v] of Object.entries({ x: '6778', y: '0', z: '0', vx: '0', vy: '7.67', vz: '1' })) {
        input(id).value = v;
      }
      click('calc-convert-btn');
      click('calc-copy-btn');
      const text = clip(writeText);

      expect(text).toContain(`[${defaultSensor.name}]`);
      expect(text).toMatch(/a=\S+ e=\S+ i=\S+ RAAN=/u);
      expect(text).toContain('RA=');
      expect(text).toContain('Lat=');
    });

    it('leaves out the Classical line for a position-only input', () => {
      const writeText = vi.fn().mockResolvedValue(undefined);

      mockClipboard(writeText);
      click('calc-convert-btn');
      click('calc-copy-btn');

      expect(clip(writeText)).not.toContain('RAAN=');
    });

    it('omits the RAE line when no sensor is selected', () => {
      const writeText = vi.fn().mockResolvedValue(undefined);

      mockClipboard(writeText);
      ServiceLocator.getSensorManager().currentSensors = [];
      click('calc-convert-btn');
      click('calc-copy-btn');

      expect(clip(writeText)).not.toContain('[');
    });

    it('warns when the clipboard write is rejected', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'));

      mockClipboard(writeText);
      click('calc-convert-btn');
      click('calc-copy-btn');
      await Promise.resolve();
      await Promise.resolve();

      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('rebuildInputFields_ and applyPendingRestore_', () => {
    it('does nothing when the input container is missing', () => {
      getEl('calc-input-fields')!.remove();

      expect(() => plugin['rebuildInputFields_']()).not.toThrow();
      expect(document.getElementById('calc-in-x')).toBeNull();
    });

    it('builds the fields for the current frame and hides the velocity toggle for non-Cartesian frames', () => {
      setFrame('LLA');

      expect(input('lat')).not.toBeNull();
      expect(document.getElementById('calc-in-x')).toBeNull();
      expect(getEl('calc-velocity-toggle')!.style.display).toBe('none');
      expect(getEl('calc-velocity-fields')!.style.display).toBe('none');
    });

    it('shows the velocity toggle for Cartesian frames and the fields only when enabled', () => {
      setFrame('ITRF');

      expect(getEl('calc-velocity-toggle')!.style.display).toBe('block');
      expect(getEl('calc-velocity-fields')!.style.display).toBe('none');

      plugin['showVelocity_'] = true;
      plugin['rebuildInputFields_']();

      expect(getEl('calc-velocity-fields')!.style.display).toBe('block');
    });

    it('applies pending restore values to matching fields once, ignoring unknown ids', () => {
      plugin['pendingRestoreValues_'] = { x: '1234', nonexistent: '9' };
      plugin['rebuildInputFields_']();

      expect(input('x').value).toBe('1234');
      expect(plugin['pendingRestoreValues_']).toBeNull();

      plugin['rebuildInputFields_']();
      expect(input('x').value).not.toBe('1234');
    });
  });
});
