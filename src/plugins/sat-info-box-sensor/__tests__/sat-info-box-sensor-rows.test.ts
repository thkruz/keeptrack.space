import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('SatInfoBoxSensor row writers', () => {
  let plugin: SatInfoBoxSensor;
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new SatInfoBoxSensor();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('row-test-host')?.remove();
  });

  describe('updateSensorInfo_', () => {
    it('ignores a missing object', () => {
      const vis = vi.spyOn(p(), 'updateSensorVisibility_');

      p().updateSensorInfo_(null);
      p().updateSensorInfo_(undefined);

      expect(vis).not.toHaveBeenCalled();
    });

    it('hides the sun row when no sensor is selected', () => {
      if (!document.getElementById('sat-sun')) {
        document.body.insertAdjacentHTML('beforeend', '<div id="row-test-host"><div><span id="sat-sun"></span></div></div>');
      }
      const sunEl = document.getElementById('sat-sun')!;
      const sunRow = (sunEl.closest('.sat-info-row') ?? sunEl.parentElement) as HTMLElement;

      sunRow.style.display = 'block';
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      const sun = vi.spyOn(p(), 'calculateSunStatus_').mockImplementation(() => undefined);

      p().updateSensorInfo_(defaultSat);

      expect(sunRow.style.display).toBe('none');
      expect(sun).not.toHaveBeenCalled();
    });

    it('computes the sun status when a sensor is selected', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      const sun = vi.spyOn(p(), 'calculateSunStatus_').mockImplementation(() => undefined);

      p().updateSensorInfo_(defaultSat);

      expect(sun).toHaveBeenCalledWith(defaultSat);
    });
  });

  describe('writeNextPassRow_', () => {
    const row = () => {
      const el = document.createElement('div');

      return el;
    };

    it('writes the computed text when the object is not in view', () => {
      const el = row();

      p().nextPassText_ = '2026-01-01 00:00:00 UTC';
      p().nextPassCache_ = { resultMs: 1000 };
      p().writeNextPassRow_(el, false, 5000);

      expect(el.innerHTML).toBe('2026-01-01 00:00:00 UTC');
    });

    it('writes "in progress" when in view and the cached rise is behind the clock', () => {
      const el = row();

      p().nextPassText_ = 'later';
      p().nextPassCache_ = { resultMs: 1000 };
      p().writeNextPassRow_(el, true, 5000);

      expect(el.innerHTML).not.toBe('later');
      expect(el.innerHTML.length).toBeGreaterThan(0);
    });

    it('keeps the text when in view but the rise is still ahead, or nothing is cached', () => {
      const el = row();

      p().nextPassText_ = 'later';
      p().nextPassCache_ = { resultMs: 9000 };
      p().writeNextPassRow_(el, true, 5000);
      expect(el.innerHTML).toBe('later');

      el.innerHTML = '';
      p().nextPassCache_ = null;
      p().writeNextPassRow_(el, true, 5000);
      expect(el.innerHTML).toBe('later');
    });
  });

  describe('updateRaDec_', () => {
    const els = () => ({ ra: document.createElement('div'), dec: document.createElement('div') });
    const call = (e: { ra: HTMLElement | null; dec: HTMLElement | null }, obj: unknown) =>
      (SatInfoBoxSensor as any).updateRaDec_(e, obj, defaultSensor, new Date('2026-01-01T00:00:00Z'));

    it('shows not-applicable for objects that are not satellites', () => {
      const e = els();

      call(e, {});

      expect(e.ra.innerHTML).not.toContain('°');
      expect(e.ra.innerHTML.length).toBeGreaterThan(0);
      expect(e.dec.innerHTML).toBe(e.ra.innerHTML);
    });

    it('formats the topocentric right ascension and declination for a satellite', () => {
      const e = els();

      vi.spyOn(SatInfoBoxSensor, 'computeTopocentricRaDec_').mockReturnValue({ ra: 12.5, dec: -3.25 });

      call(e, defaultSat);

      expect(e.ra.innerHTML).toContain('12');
      expect(e.ra.innerHTML.endsWith('°')).toBe(true);
      expect(e.dec.innerHTML).toContain('3');
      expect(e.dec.innerHTML.endsWith('°')).toBe(true);
    });

    it('reports a calculation failure on both rows', () => {
      const e = els();

      vi.spyOn(SatInfoBoxSensor, 'computeTopocentricRaDec_').mockImplementation(() => {
        throw new Error('bad tle');
      });

      call(e, defaultSat);

      expect(e.ra.innerHTML.length).toBeGreaterThan(0);
      expect(e.ra.innerHTML).not.toContain('°');
      expect(e.dec.innerHTML).toBe(e.ra.innerHTML);
    });

    it('skips missing elements', () => {
      expect(() => call({ ra: null, dec: null }, {})).not.toThrow();
      const only = { ra: document.createElement('div'), dec: null };

      call(only, {});
      expect(only.ra.innerHTML.length).toBeGreaterThan(0);
    });
  });
});
