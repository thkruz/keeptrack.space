import { ServiceLocator } from '@app/engine/core/service-locator';
import { VideoDirectorPlugin } from '@app/plugins/video-director/video-director';
import { DIRECTION_TOGGLES, SPEED_CONFIGS } from '@app/plugins/video-director/video-director-core';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('VideoDirectorPlugin form sync helpers', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let plugin: any;

  const buildForm = () => {
    const speeds = SPEED_CONFIGS.map((c) => `<input id="${c.id}" />`).join('');
    const toggles = DIRECTION_TOGGLES.map((t) => `<input id="${t.id}" type="checkbox" />`).join('');

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="vd-test-form">${speeds}${toggles}` +
        '<input id="video-director-selectedColor" type="checkbox" /><input id="video-director-blackEarth" type="checkbox" />' +
        '<input id="video-director-milkyWay" type="checkbox" />' +
        '<button id="video-director-rotate"><span class="kt-action-label">x</span></button></div>'
    );
  };

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new VideoDirectorPlugin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('vd-test-form')?.remove();
  });

  describe('hasRotateDirection_', () => {
    const flags = ['isAutoRotateL', 'isAutoRotateR', 'isAutoRotateU', 'isAutoRotateD'] as const;

    it('is false when no rotate flag is set and true for each single flag', () => {
      flags.forEach((f) => {
        settingsManager[f] = false;
      });
      expect(plugin.hasRotateDirection_()).toBe(false);
      flags.forEach((f) => {
        settingsManager[f] = true;
        expect(plugin.hasRotateDirection_()).toBe(true);
        settingsManager[f] = false;
      });
    });
  });

  describe('syncFormFromSettings_', () => {
    it('writes the stored speeds, direction flags and display toggles into the form', () => {
      buildForm();
      SPEED_CONFIGS.forEach((c) => {
        (settingsManager as unknown as Record<string, number>)[c.flag] = 0.37;
      });
      DIRECTION_TOGGLES.forEach((t) => {
        (settingsManager as unknown as Record<string, boolean>)[t.flag] = true;
      });
      settingsManager.selectedColor = [1, 1, 1, 0];
      settingsManager.isBlackEarth = true;
      settingsManager.isDrawMilkyWay = true;
      ServiceLocator.getMainCamera().state.isAutoRotate = true;

      plugin.syncFormFromSettings_();

      SPEED_CONFIGS.forEach((c) => {
        expect((document.getElementById(c.id) as HTMLInputElement).value).toBe('0.37');
      });
      DIRECTION_TOGGLES.forEach((t) => {
        expect((document.getElementById(t.id) as HTMLInputElement).checked).toBe(true);
      });
      expect((document.getElementById('video-director-selectedColor') as HTMLInputElement).checked).toBe(true);
      expect((document.getElementById('video-director-blackEarth') as HTMLInputElement).checked).toBe(true);
      expect((document.getElementById('video-director-milkyWay') as HTMLInputElement).checked).toBe(true);
      expect(document.querySelector('#video-director-rotate .kt-action-label')?.textContent).not.toBe('x');
    });

    it('clears the checkboxes when the settings are off', () => {
      buildForm();
      DIRECTION_TOGGLES.forEach((t) => {
        (settingsManager as unknown as Record<string, boolean>)[t.flag] = false;
        (document.getElementById(t.id) as HTMLInputElement).checked = true;
      });
      settingsManager.selectedColor = [1, 1, 1, 1];
      settingsManager.isBlackEarth = false;
      settingsManager.isDrawMilkyWay = false;

      plugin.syncFormFromSettings_();

      DIRECTION_TOGGLES.forEach((t) => {
        expect((document.getElementById(t.id) as HTMLInputElement).checked).toBe(false);
      });
      expect((document.getElementById('video-director-selectedColor') as HTMLInputElement).checked).toBe(false);
      expect((document.getElementById('video-director-blackEarth') as HTMLInputElement).checked).toBe(false);
    });
  });
});
