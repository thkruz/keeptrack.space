/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { BATCH_MAX_COUNT } from '@app/plugins/reports/batch-report-core';
import { ReportsPlugin } from '@app/plugins/reports/reports';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { Satellite, TleLine1, TleLine2 } from 'ootk';
import { vi } from 'vitest';

const l = (key: string): string => t7e(`plugins.ReportsPlugin.${key}` as Parameters<typeof t7e>[0]);

describe('ReportsPlugin extracted helpers', () => {
  let plugin: ReportsPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const report = (id: string) => ReportsPlugin.getRegisteredReports().find((r) => r.id === id)!;
  const btn = (id: string) => getEl(`${id}-btn`) as HTMLButtonElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new ReportsPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('uiManagerFinal_ wiring (bound by websiteInit)', () => {
    it('re-reads the options when any option control changes', () => {
      const read = vi.spyOn(p(), 'readOptionsFromForm_').mockImplementation(() => undefined);

      for (const id of ['reports-window', 'reports-step', 'reports-format', 'reports-conj-window']) {
        getEl(id)!.dispatchEvent(new Event('change'));
      }

      expect(read).toHaveBeenCalledTimes(4);
    });

    it('applies the chosen batch source and refreshes the rows', () => {
      const select = getEl('reports-source') as HTMLSelectElement;
      const refresh = vi.spyOn(p(), 'updateReportAvailability_');

      select.value = 'watchlist';
      select.dispatchEvent(new Event('change'));

      expect(p().batchSource_).toBe('watchlist');
      expect(refresh).toHaveBeenCalledOnce();
    });

    it('flags a batch as cancelled from the cancel button', () => {
      p().batchCancelled_ = false;
      getEl('reports-batch-cancel-btn')!.click();

      expect(p().batchCancelled_).toBe(true);
    });

    it('binds nothing and does not throw when the menu has none of its controls', () => {
      for (const id of ['reports-window', 'reports-step', 'reports-format', 'reports-conj-window', 'reports-source', 'reports-batch-cancel-btn', 'reports-menu']) {
        getEl(id)!.remove();
      }
      for (const r of ReportsPlugin.getRegisteredReports()) {
        document.getElementById(r.id + '-btn')?.remove();
      }

      const generate = vi.spyOn(p(), 'generateReport_').mockImplementation(() => undefined);
      const windowBefore = p().windowSec_;
      const stepBefore = p().stepSec_;

      p().uiManagerFinal_();

      expect(document.getElementById('reports-window')).toBeNull();
      expect(document.getElementById('lla-report-btn')).toBeNull();
      expect(generate).not.toHaveBeenCalled();
      expect(p().windowSec_).toBe(windowBefore);
      expect(p().stepSec_).toBe(stepBefore);
    });

    it('runs a report from its button', () => {
      const generate = vi.spyOn(p(), 'generateReport_').mockImplementation(() => undefined);

      btn('lla-report').click();

      expect(generate).toHaveBeenCalledWith(report('lla-report'));
    });
  });

  describe('report row state', () => {
    it('hides unsupported batch reports and restores them when switching back', () => {
      vi.spyOn(ReportsPlugin as never, 'isSensorSelectedSafe_').mockReturnValue(false as never);
      p().batchSource_ = 'search';
      p().updateReportAvailability_();

      expect(btn('conjunction-report').hidden).toBe(true);
      expect(btn('conjunction-report').disabled).toBe(true);
      expect(getEl('reports-menu')!.hasAttribute('data-batch')).toBe(true);
      expect(btn('aer-report').hidden).toBe(false);
      expect(btn('conjunction-report').getAttribute('kt-tooltip')).toBe(l('batch.unavailable'));
      // Eligible but needs a sensor, and none is selected.
      expect(btn('aer-report').disabled).toBe(true);
      expect(btn('aer-report').getAttribute('kt-tooltip')).toBe(report('aer-report').description ?? report('aer-report').name);
      expect(btn('lla-report').disabled).toBe(false);
      p().batchSource_ = 'selected';
      p().updateReportAvailability_();
      expect(btn('conjunction-report').hidden).toBe(false);
      expect(getEl('reports-menu')!.hasAttribute('data-batch')).toBe(false);
    });

    it('in batch mode enables a sensor report once a sensor is selected', () => {
      vi.spyOn(ReportsPlugin as never, 'isSensorSelectedSafe_').mockReturnValue(true as never);
      p().batchSource_ = 'watchlist';
      p().updateReportAvailability_();

      expect(btn('aer-report').disabled).toBe(false);
    });

    it('treats a throwing sensor manager as no sensor', () => {
      vi.spyOn(ServiceLocator, 'getSensorManager').mockImplementation(() => {
        throw new Error('no sensor manager');
      });

      expect(ReportsPlugin['isSensorSelectedSafe_']()).toBe(false);
    });

    it('skips a report whose button is not in the DOM', () => {
      getEl('lla-report-btn')!.remove();

      expect(ReportsPlugin['updateReportButton_'](report('lla-report'), false, true, null)).toBeNull();
    });

    it('single-object mode returns the unavailable reason and disables the row', () => {
      const element = document.createElement('button');
      const gated = { id: 'gated', name: 'Gated', description: 'does things', unavailableReason: () => 'needs a thing', generate: vi.fn() };

      const reason = ReportsPlugin['updateSingleButton_'](element, gated, defaultSat, true);

      expect(reason).toBe('needs a thing');
      expect(element.disabled).toBe(true);
      expect(element.getAttribute('kt-tooltip')).toBe('needs a thing');
    });

    it('hides a row only while its source type is unsupported', () => {
      const element = document.createElement('button');
      const report = { id: 'example', name: 'Example', isSupported: () => false, generate: vi.fn() };

      ReportsPlugin['updateSingleButton_'](element, report, defaultSat, true);
      expect(element.hidden).toBe(true);
      ReportsPlugin['updateSingleButton_'](element, { ...report, isSupported: () => true }, defaultSat, true);
      expect(element.hidden).toBe(false);
    });

    it('single-object mode shows the description for an available row', () => {
      const element = document.createElement('button');
      const open = { id: 'open', name: 'Open', description: 'does things', isSupported: () => true, generate: vi.fn() };

      expect(ReportsPlugin['updateSingleButton_'](element, open, defaultSat, true)).toBeNull();
      expect(element.disabled).toBe(false);
      expect(element.getAttribute('kt-tooltip')).toBe('does things');
    });
  });

  describe('batch preparation', () => {
    it('warns and stops when the source resolves to no objects', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.spyOn(p(), 'watchlistIds_').mockReturnValue([]);
      p().batchSource_ = 'watchlist';

      expect(p().resolveBatchRun_()).toBeNull();
      expect(warn).toHaveBeenCalledWith(l('batch.empty'));
    });

    it('warns about a truncated list and returns the capped ids once confirmed', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
      vi.spyOn(p(), 'watchlistIds_').mockReturnValue(Array.from({ length: BATCH_MAX_COUNT + 1 }, (_, i) => i));
      p().batchSource_ = 'watchlist';

      const ids = p().resolveBatchRun_() as number[];

      expect(ids).toHaveLength(BATCH_MAX_COUNT);
      expect(warn).toHaveBeenCalledWith(
        l('batch.truncated')
          .replace('{max}', String(BATCH_MAX_COUNT))
          .replace('{count}', String(BATCH_MAX_COUNT + 1))
      );
    });

    it('returns a small list without asking for confirmation', () => {
      const confirmSpy = vi.spyOn(globalThis, 'confirm');

      vi.spyOn(p(), 'watchlistIds_').mockReturnValue([1, 2]);
      p().batchSource_ = 'watchlist';

      expect(p().resolveBatchRun_()).toEqual([1, 2]);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('batchObjectResult_ gives an empty row for a missing object', () => {
      expect(p().batchObjectResult_(report('lla-report'), null, null)).toEqual({ sccNum: '', name: '', data: null });
    });

    it('batchObjectResult_ keeps the identity but no data for an unsupported object', () => {
      const unsupported = { id: 'u', name: 'U', isSupported: () => false, generate: vi.fn() };
      const result = p().batchObjectResult_(unsupported, null, defaultSat);

      expect(result).toEqual({ sccNum: defaultSat.sccNum, name: defaultSat.name, data: null });
      expect(unsupported.generate).not.toHaveBeenCalled();
    });

    it('batchObjectResult_ keeps the identity but no data when generation throws', () => {
      const failing = {
        id: 'f',
        name: 'F',
        generate: () => {
          throw new Error('boom');
        },
      };

      expect(p().batchObjectResult_(failing, null, defaultSat)).toEqual({ sccNum: defaultSat.sccNum, name: defaultSat.name, data: null });
    });

    it('batchObjectResult_ returns the generated data', () => {
      const data = { filename: 'f', header: '', table: { headers: ['v'], rows: [['1']] } };
      const ok = { id: 'ok', name: 'OK', generate: () => data };

      expect(p().batchObjectResult_(ok, null, defaultSat).data).toBe(data);
    });

    it('generateBatchReport_ refuses a report a batch cannot run', async () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      await p().generateBatchReport_(report('conjunction-report'));

      expect(warn).toHaveBeenCalledWith(l('batch.unavailable'));
    });

    it('generateBatchReport_ does nothing while a batch is already running', async () => {
      const resolve = vi.spyOn(p(), 'resolveBatchRun_');

      p().isBatchRunning_ = true;
      await p().generateBatchReport_(report('lla-report'));

      expect(resolve).not.toHaveBeenCalled();
    });

    it('generateBatchReport_ stops when a sensor report has no sensor', async () => {
      const saveBatch = vi.spyOn(p(), 'saveBatch_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'watchlistIds_').mockReturnValue([defaultSat.id]);
      vi.spyOn(p(), 'getSensor_').mockReturnValue(null);
      p().batchSource_ = 'watchlist';
      await p().generateBatchReport_(report('aer-report'));

      expect(saveBatch).not.toHaveBeenCalled();
      expect(p().isBatchRunning_).toBe(false);
    });
  });

  describe('options persistence helpers', () => {
    it('applyStoredSettings_ takes valid values and ignores wrong types and unknown conjunction windows', () => {
      p().windowSec_ = 111;
      p().stepSec_ = 222;
      p().conjHalfWidthSec_ = 333;
      p().applyStoredSettings_({ windowSec: 'x', stepSec: 'y', conjHalfWidthSec: 1 });

      expect(p().windowSec_).toBe(111);
      expect(p().stepSec_).toBe(222);
      expect(p().conjHalfWidthSec_).toBe(333);

      p().applyStoredSettings_({ windowSec: 7200, stepSec: 30, format: 'json' });

      expect(p().windowSec_).toBe(7200);
      expect(p().stepSec_).toBe(30);
      expect(p().format_).toBe('json');
    });

    it('reflectOptionsInForm_ writes the options into the controls and tolerates missing ones', () => {
      p().conjHalfWidthSec_ = 72 * 3600;
      p().format_ = 'csv';
      p().reflectOptionsInForm_();

      expect((getEl('reports-format') as HTMLSelectElement).value).toBe('csv');

      getEl('reports-window')!.remove();
      getEl('reports-step')!.remove();
      getEl('reports-format')!.remove();
      getEl('reports-conj-window')!.remove();

      expect(() => p().reflectOptionsInForm_()).not.toThrow();
    });

    it('errorText_ uses the message of an Error and stringifies anything else', () => {
      expect(ReportsPlugin['errorText_'](new Error('bad'))).toBe('bad');
      expect(ReportsPlugin['errorText_']('plain')).toBe('plain');
    });
  });

  describe('popup helpers', () => {
    it('previewMaxChars_ sizes the preview to the popup width and leaves it open when unknown', () => {
      expect(ReportsPlugin['previewMaxChars_']({ innerWidth: 1000 } as unknown as Window)).toBe(Math.floor(980 / 7.3));
      expect(ReportsPlugin['previewMaxChars_']({ innerWidth: 0 } as unknown as Window)).toBeUndefined();
      expect(ReportsPlugin['previewMaxChars_']({} as unknown as Window)).toBeUndefined();
    });

    it('buildCopyButton_ writes the report text to the popup clipboard on click', () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      const win = { document, navigator: { clipboard: { writeText } } } as unknown as Window;
      const button = ReportsPlugin['buildCopyButton_'](win, 'the report');

      button.click();

      expect(writeText).toHaveBeenCalledWith('the report');
      expect(button.style.marginLeft).toBe('12px');
    });

    it('buildCopyButton_ swallows a clipboard rejection and a missing clipboard', async () => {
      const rejecting = vi.fn().mockRejectedValue(new Error('denied'));
      const win = { document, navigator: { clipboard: { writeText: rejecting } } } as unknown as Window;

      ReportsPlugin['buildCopyButton_'](win, 'x').click();
      await Promise.resolve();

      expect(rejecting).toHaveBeenCalledOnce();

      const bare = { document, navigator: {} } as unknown as Window;

      expect(() => ReportsPlugin['buildCopyButton_'](bare, 'x').click()).not.toThrow();
    });
  });

  describe('burn history', () => {
    it('burnSummaryOf_ maps a record, defaulting an unknown frame, missing delta-V, source and label', () => {
      const full = ReportsPlugin['burnSummaryOf_']({ epochMs: 0, frame: 'ric', inputDvMs: { x: 1, y: 2, z: 3 }, magnitudeMs: 4, source: 'user', label: 'b1' } as never);
      const bare = ReportsPlugin['burnSummaryOf_']({ epochMs: 0, frame: 'other', magnitudeMs: 4 } as never);

      expect(full).toEqual({ epochIso: '1970-01-01T00:00:00.000Z', frame: 'ric', inputDeltaVMs: [1, 2, 3], magnitudeMs: 4, source: 'user', label: 'b1' });
      expect(bare).toEqual({ epochIso: '1970-01-01T00:00:00.000Z', frame: 'unknown', inputDeltaVMs: [0, 0, 0], magnitudeMs: 4, source: 'unknown', label: null });
    });
  });

  describe('generateManeuverReport_', () => {
    const L1 = '1 39084U 13008A   22221.78099992  .00000176  00000-0  49109-4 0  9999';
    const L2 = '2 39084  98.2198 291.4222 0001287  95.0667 265.0678 14.57105218504766';
    const makeSat = (id: number, name: string, scc: string): Satellite =>
      new Satellite({ id, name, tle1: L1.replace('39084', scc) as TleLine1, tle2: L2.replace('39084', scc) as TleLine2 });
    const parent = makeSat(1, 'PARENT', '39084');
    const clone = makeSat(3, 'CLONE', '90000');

    clone.derivedFromSccNum = '39084';

    it('rejects an object that is not an analyst clone', () => {
      expect(() => p().generateManeuverReport_(parent, null, p().buildContext_(parent))).toThrow(l('reasons.selectAnalyst'));
    });

    it('rejects a clone whose parent is not in the catalog', () => {
      vi.spyOn(p(), 'findSatellite_').mockReturnValue(null);

      expect(() => p().generateManeuverReport_(clone, null, p().buildContext_(clone))).toThrow(l('errorMsgs.parentNotFound').replace('{scc}', '39084'));
    });

    it('explains the missing diff when the two screening runs are not retained', () => {
      vi.spyOn(p(), 'findSatellite_').mockReturnValue(parent);
      vi.spyOn(p(), 'getRetainedScreeningRuns_').mockReturnValue([]);

      const data = p().generateManeuverReport_(clone, null, p().buildContext_(clone));
      const option = data.json.maneuverOptions[0];

      expect(option.screeningDiff).toBeNull();
      expect(option.screeningDiffUnavailableReason).toBe(l('reasons.screeningRunsMissing').replace('{parent}', '39084').replace('{analyst}', '90000'));
    });

    it('builds the diff from the retained runs and ignores a secondary that is the parent itself', () => {
      vi.spyOn(p(), 'findSatellite_').mockReturnValue(parent);
      vi.spyOn(p(), 'getRetainedScreeningRuns_').mockReturnValue([
        { primaryId: '90000', startTimeMs: 0, endTimeMs: 1, rows: [{ secondaryId: '22707', tcaMs: 2000, missDistance: 2, probabilityOfCollision: 1e-7 }] },
        { primaryId: '39084', startTimeMs: 0, endTimeMs: 1, rows: [{ secondaryId: '27493', tcaMs: 1000, missDistance: 3, probabilityOfCollision: 3e-6 }] },
      ]);

      const ctx = { ...p().buildContext_(clone), secondary: parent };
      const data = p().generateManeuverReport_(clone, null, ctx);

      expect(data.json.maneuverOptions[0].screeningDiff).not.toBeNull();
      expect(data.json.objects.map((o: { role: string }) => o.role)).toEqual(['parent', 'analyst']);
    });
  });
});
