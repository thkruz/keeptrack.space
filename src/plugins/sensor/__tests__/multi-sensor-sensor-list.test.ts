import { SatMath } from '@app/app/analysis/sat-math';
import { SoundNames } from '@app/engine/audio/sounds';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S = MultiSensorLookAnglesPlugin as any;

const sensorNamed = (objName: string | undefined, over: Record<string, unknown> = {}) => Object.assign(Object.create(defaultSensor), { objName, ...over });

describe('MultiSensorLookAnglesPlugin sensor list', () => {
  let plugin: MultiSensorLookAnglesPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const alpha = sensorNamed('ALPHA', { uiName: 'Alpha Site' });
  const bravo = sensorNamed('BRAVO', { uiName: undefined, shortName: 'BRV' });
  const charlie = sensorNamed('CHARLIE', { uiName: undefined, shortName: undefined });
  const noName = sensorNamed(undefined);
  let multiSite: ReturnType<typeof vi.fn>;
  let play: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new MultiSensorLookAnglesPlugin();
    document.body.innerHTML = '<div id="multi-sensor-look-angles-sensor-list">stale</div>';
    p().disabledSensors_.length = 0;
    p().disabledSensors_.push(bravo);
    vi.spyOn(p(), 'getSelectableSensors_').mockReturnValue([alpha, bravo, charlie, noName]);
    multiSite = vi.fn();
    p().getlookanglesMultiSite_ = multiSite;
    play = vi.spyOn(ServiceLocator.getSoundManager()!, 'play').mockImplementation(() => undefined);
    play.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('rebuildSensorList_', () => {
    it('throws the not-found error from getEl, before any look angles are computed, when the list container is missing', () => {
      document.body.innerHTML = '';

      expect(() => p().rebuildSensorList_(defaultSat)).toThrow("Element with id 'multi-sensor-look-angles-sensor-list' not found!");
      expect(multiSite).not.toHaveBeenCalled();
    });

    it('replaces the old content with one toggle per named sensor, labelled uiName, shortName then objName', () => {
      p().rebuildSensorList_(defaultSat);

      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('#multi-sensor-look-angles-sensor-list button'));

      expect(document.getElementById('multi-sensor-look-angles-sensor-list')!.textContent).not.toContain('stale');
      expect(buttons.map((b) => b.innerText)).toEqual(['Alpha Site', 'BRV', 'CHARLIE']);
      expect(buttons.map((b) => b.classList.contains('is-on'))).toEqual([true, false, true]);
      expect(buttons.map((b) => b.classList.contains('is-off'))).toEqual([false, true, false]);
      expect(buttons.every((b) => b.type === 'button' && b.classList.contains('msla-sensor-toggle'))).toBe(true);
    });

    it('computes look angles for the enabled sensors only', () => {
      p().rebuildSensorList_(defaultSat);

      expect(multiSite).toHaveBeenCalledTimes(1);
      expect(multiSite).toHaveBeenCalledWith(defaultSat, [alpha, charlie]);
    });

    it('re-enables a sensor and recomputes when its button is clicked', () => {
      p().rebuildSensorList_(defaultSat);
      multiSite.mockClear();
      const buttons = document.querySelectorAll<HTMLButtonElement>('#multi-sensor-look-angles-sensor-list button');

      buttons[1].click();

      expect(buttons[1].classList.contains('is-on')).toBe(true);
      expect(p().disabledSensors_).toEqual([]);
      expect(multiSite).toHaveBeenCalledWith(defaultSat, [alpha, bravo, charlie]);
    });

    it('disables a sensor and recomputes when an enabled button is clicked', () => {
      p().rebuildSensorList_(defaultSat);
      multiSite.mockClear();
      const buttons = document.querySelectorAll<HTMLButtonElement>('#multi-sensor-look-angles-sensor-list button');

      buttons[0].click();

      expect(buttons[0].classList.contains('is-off')).toBe(true);
      expect(p().disabledSensors_).toEqual([bravo, alpha]);
      expect(multiSite).toHaveBeenCalledWith(defaultSat, [charlie]);
    });
  });

  describe('toggleSensorButton_', () => {
    it('turns an off sensor on, removes only it from the disabled list and plays the on sound', () => {
      const button = document.createElement('button');

      button.classList.add('is-off');
      p().disabledSensors_.push(alpha);
      p().toggleSensorButton_(button, bravo);

      expect(button.classList.contains('is-on')).toBe(true);
      expect(button.classList.contains('is-off')).toBe(false);
      expect(p().disabledSensors_).toEqual([alpha]);
      expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_ON);
    });

    it('turns an on sensor off, adds it to the disabled list and plays the off sound', () => {
      const button = document.createElement('button');

      button.classList.add('is-on');
      p().toggleSensorButton_(button, alpha);

      expect(button.classList.contains('is-off')).toBe(true);
      expect(button.classList.contains('is-on')).toBe(false);
      expect(p().disabledSensors_).toEqual([bravo, alpha]);
      expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_OFF);
    });
  });

  describe('sampleOem_', () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const sensor = sensorNamed('ALPHA');

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('returns null outside the ephemeris range', () => {
      const oem = { getRae: vi.fn().mockReturnValue(null) };

      expect(S.sampleOem_(oem, now, sensor)).toBeNull();
      expect(oem.getRae).toHaveBeenCalledWith(now, sensor);
    });

    it('returns the measured pass with the sensor name when the satellite is in view', () => {
      const oem = { getRae: vi.fn().mockReturnValue({ el: 30, az: 100, rng: 900 }) };

      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);

      expect(S.sampleOem_(oem, now, sensor)).toEqual({ time: now.toISOString(), el: 30, az: 100, rng: 900, objName: 'ALPHA' });
    });

    it('uses an empty sensor name when an in-view sensor has none', () => {
      const oem = { getRae: vi.fn().mockReturnValue({ el: 1, az: 2, rng: 3 }) };

      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);

      expect(S.sampleOem_(oem, now, sensorNamed(undefined)).objName).toBe('');
    });

    it('returns an empty-time zero pass when the satellite is out of view', () => {
      const oem = { getRae: vi.fn().mockReturnValue({ el: -5, az: 100, rng: 900 }) };

      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(false);

      expect(S.sampleOem_(oem, now, sensor)).toEqual({ time: '', el: 0, az: 0, rng: 0, objName: '' });
    });
  });
});
