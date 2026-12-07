/* eslint-disable dot-notation */

import { SatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { RicPlot } from '@app/plugins/plot-analysis/ric-plots';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('RicPlot header, disabled reason and orbit selector', () => {
  let plugin: RicPlot;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new RicPlot();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('getDisabledReason', () => {
    it('asks for a primary satellite first', () => {
      SatSelection.getInstance().selectedSat = -1;

      expect(plugin.getDisabledReason()).toMatch(/\S/u);
      expect(plugin.getDisabledReason()).not.toBeNull();
    });

    it('asks for a secondary when only the primary is selected', () => {
      SatSelection.getInstance().selectedSat = 5;
      mockSelection({ secondarySatObj: null });
      const first = plugin.getDisabledReason();

      SatSelection.getInstance().selectedSat = -1;

      expect(first).not.toBeNull();
      expect(first).not.toBe(plugin.getDisabledReason());
    });

    it('is null when both satellites are selected', () => {
      SatSelection.getInstance().selectedSat = 5;
      mockSelection({ secondarySatObj: { id: 6 } });
      expect(plugin.getDisabledReason()).toBeNull();
    });
  });

  describe('orbit selector', () => {
    const mountSelect = (value: string) => {
      const select = document.createElement('select');

      select.id = plugin.orbitsSelectId;
      select.innerHTML = `<option value="${value}" selected>${value}</option>`;
      document.body.appendChild(select);

      return select;
    };

    it('stores the chosen orbit count and re-plots while the menu is open', () => {
      const select = mountSelect('10');
      const createSpy = vi.spyOn(plugin, 'createPlot').mockImplementation(() => undefined);
      const canvas = document.createElement('div');

      canvas.id = plugin.plotCanvasId;
      document.body.appendChild(canvas);
      vi.spyOn(plugin, 'getPlotData').mockReturnValue([]);
      p().isMenuButtonActive = true;

      p().uiManagerFinal_();
      select.dispatchEvent(new Event('change'));

      expect(p().orbits_).toBe(10);
      expect(createSpy).toHaveBeenCalledWith([], canvas);
    });

    it('stores the orbit count but does not plot while the menu is closed', () => {
      const select = mountSelect('3');
      const createSpy = vi.spyOn(plugin, 'createPlot').mockImplementation(() => undefined);

      p().isMenuButtonActive = false;
      p().uiManagerFinal_();
      select.dispatchEvent(new Event('change'));

      expect(p().orbits_).toBe(3);
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('ignores a non-numeric selection', () => {
      const select = mountSelect('abc');
      const before = p().orbits_;

      p().uiManagerFinal_();
      select.dispatchEvent(new Event('change'));

      expect(p().orbits_).toBe(before);
    });
  });

  describe('updateInfo_', () => {
    const mountHeader = () => {
      for (const id of ['ric-sat-primary', 'ric-sat-secondary', plugin.assessmentId]) {
        const el = document.createElement('div');

        el.id = id;
        document.body.appendChild(el);
      }
    };
    const sat = (name: string, sccNum: string, over: Record<string, number> = {}) => ({
      name,
      sccNum,
      inclination: 51.6,
      rightAscension: 100,
      period: 92,
      ...over,
    });

    it('writes both satellite names and numbers and the relationship assessment', () => {
      mountHeader();
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(sat('PRI', '00001') as never);
      mockSelection({ secondarySatObj: sat('SEC', '00002') });
      p().updateInfo_([{ range: 12 }, { range: 30 }]);

      expect(document.getElementById('ric-sat-primary')?.textContent).toContain('PRI (00001)');
      expect(document.getElementById('ric-sat-secondary')?.textContent).toContain('SEC (00002)');
      const assessment = document.getElementById(plugin.assessmentId)!;

      expect(assessment.dataset.relationship).toBe('closely-spaced');
      expect(assessment.innerHTML).toContain('Range now 12.0 km');
    });

    it('omits the current range when there are no points', () => {
      mountHeader();
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(sat('PRI', '00001') as never);
      mockSelection({ secondarySatObj: sat('SEC', '00002') });
      p().updateInfo_([]);

      expect(document.getElementById(plugin.assessmentId)?.innerHTML).not.toContain('Range now');
    });

    it('clears the labels and the assessment when a satellite is missing', () => {
      mountHeader();
      const assessment = document.getElementById(plugin.assessmentId)!;

      assessment.textContent = 'old';
      assessment.dataset.relationship = 'co-orbital';
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(null as never);
      mockSelection({ secondarySatObj: null });
      p().updateInfo_([]);

      expect(document.getElementById('ric-sat-primary')?.textContent).toBe('');
      expect(document.getElementById('ric-sat-secondary')?.textContent).toBe('');
      expect(assessment.textContent).toBe('');
      expect(assessment.dataset.relationship).toBeUndefined();
    });

    it('returns quietly when the header elements are not in the DOM', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(sat('PRI', '1') as never);

      p().updateInfo_([]);

      expect(document.getElementById(plugin.assessmentId)).toBeNull();
    });
  });
});
