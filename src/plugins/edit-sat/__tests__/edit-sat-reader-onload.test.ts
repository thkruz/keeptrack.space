import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { EditSat } from '@app/plugins/edit-sat/edit-sat';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const TLE1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9005';
const TLE2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.49401438 25004';

describe('EditSat readerOnLoad_ and rejectSccMismatch_', () => {
  let plugin: EditSat;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let warn: ReturnType<typeof vi.spyOn>;
  let fill: ReturnType<typeof vi.spyOn>;

  const fire = (target: { readyState: number; error?: unknown; result?: string }) => p().readerOnLoad_({ target } as unknown as Event);

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new EditSat();
    websiteInit(plugin);
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    fill = vi.spyOn(p(), 'populateFormFields_').mockImplementation(() => undefined);
    (getEl('es-scc') as HTMLInputElement).value = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('readerOnLoad_ early exits', () => {
    it('ignores a reader that is not done', () => {
      fire({ readyState: 1, result: `${TLE1}\n${TLE2}` });

      expect(warn).not.toHaveBeenCalled();
      expect(fill).not.toHaveBeenCalled();
    });

    it('warns when the reader reports an error', () => {
      fire({ readyState: 2, error: new Error('io'), result: `${TLE1}\n${TLE2}` });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(fill).not.toHaveBeenCalled();
    });

    it('warns when the file holds no TLE', () => {
      fire({ readyState: 2, result: 'not a tle at all' });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(fill).not.toHaveBeenCalled();
    });

    it('warns with the catalog number when the satellite is not in the catalog', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(null as never);

      fire({ readyState: 2, result: `${TLE1}\n${TLE2}` });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('25544');
      expect(fill).not.toHaveBeenCalled();
    });

    it('toasts and leaves the form alone when the elements cannot be applied', () => {
      const toast = vi.fn();

      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue({ ...defaultSat, sccNum: '25544', id: 7 } as never);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
      // A TLE the propagator cannot use: valid line shape but impossible mean motion
      const badTle2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 99.99999999 25004';

      fire({ readyState: 2, result: `${TLE1}\n${badTle2}` });

      expect(fill).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(1);
    });
  });

  describe('rejectSccMismatch_', () => {
    const catalog = () => ServiceLocator.getCatalogManager();

    it('accepts a file for the selected satellite and ignores leading zeros and case', () => {
      vi.spyOn(catalog(), 'sccNum2Id').mockReturnValue(7);
      (getEl('es-scc') as HTMLInputElement).value = 'T0001';

      expect(p().rejectSccMismatch_('t0001', { id: 7, sccNum: 'T0001' }, catalog())).toBe(false);
      expect(p().rejectSccMismatch_('025544', { id: 7, sccNum: '25544' }, catalog())).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    });

    it('accepts when the form has no catalog number', () => {
      const sccNum2Id = vi.spyOn(catalog(), 'sccNum2Id');

      expect(p().rejectSccMismatch_('25544', { id: 7, sccNum: '25544' }, catalog())).toBe(false);
      expect(sccNum2Id).not.toHaveBeenCalled();
    });

    it('rejects an alias whose own catalog number differs from the file', () => {
      vi.spyOn(catalog(), 'sccNum2Id').mockReturnValue(7);
      (getEl('es-scc') as HTMLInputElement).value = '25544';

      expect(p().rejectSccMismatch_('25575', { id: 7, sccNum: '25544' }, catalog())).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('25575');
      expect(warn.mock.calls[0][0]).toContain('25544');
    });

    it('rejects when the form selects a different satellite, naming the form number', () => {
      vi.spyOn(catalog(), 'sccNum2Id').mockReturnValue(8);
      (getEl('es-scc') as HTMLInputElement).value = '43013';

      expect(p().rejectSccMismatch_('25544', { id: 7, sccNum: '25544' }, catalog())).toBe(true);
      expect(warn.mock.calls[0][0]).toContain('43013');
    });
  });
});
