/* eslint-disable dot-notation, @typescript-eslint/no-explicit-any */

import { SatSelection } from '@app/app/ui/sat-selection';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PolarPlotPlugin } from '@app/plugins/polar-plot/polar-plot';
import { PolarPass } from '@app/plugins/polar-plot/polar-plot-pass';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const findPolarPassesMock = vi.hoisted(() => vi.fn());
const getElMock = vi.hoisted(() => ({ missing: false }));

vi.mock('@app/engine/utils/get-el', async (importOriginal) => {
  const original = await importOriginal<typeof import('@app/engine/utils/get-el')>();

  return {
    ...original,
    getEl: (...args: Parameters<typeof original.getEl>) => (getElMock.missing ? null : original.getEl(...args)),
  };
});

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/engine/utils/get-el'), { getEl: 'getEl', hideEl: 'hideEl', showEl: 'showEl' }]]);
});

vi.mock('@app/plugins/polar-plot/polar-plot-pass', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/plugins/polar-plot/polar-plot-pass')>()),
  findPolarPasses: findPolarPassesMock,
}));

const fakePass = (maxEl = 40): PolarPass =>
  ({
    samples: [{ t: new Date('2026-05-31T00:00:00Z'), az: 100, el: 5, rng: 800 }],
    aos: new Date('2026-05-31T00:00:00Z'),
    los: new Date('2026-05-31T00:05:00Z'),
    maxEl,
    culmination: new Date('2026-05-31T00:02:30Z'),
    durationMs: 5 * 60 * 1000,
    maskLimited: false,
  }) as unknown as PolarPass;

const makeCtx = () => ({
  canvas: { width: 100, height: 100 },
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  fillRect: vi.fn(),
  fillText: vi.fn(),
  clearRect: vi.fn(),
  closePath: vi.fn(),
  drawImage: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  setLineDash: vi.fn(),
  measureText: vi.fn(() => ({ width: 10 })),
});

const stubCanvas = (ctx: unknown) => {
  const realCreate = document.createElement.bind(document);

  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? { width: 0, height: 0, getContext: () => ctx } : realCreate(tag))) as never);
};

describe('PolarPlotPlugin gate coverage', () => {
  let plugin: PolarPlotPlugin;
  const p = () => plugin as any;
  const sensorManager = () => ServiceLocator.getSensorManager();

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new PolarPlotPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('addHtml wiring', () => {
    it('routes the save, copy, prev, next and size controls to their handlers', () => {
      const save = vi.spyOn(plugin as never, 'saveImage_' as never).mockImplementation(() => undefined);
      const copy = vi.spyOn(plugin as never, 'copyImage_' as never).mockImplementation(() => undefined);
      const step = vi.spyOn(plugin as never, 'stepPass_' as never).mockImplementation(() => undefined);

      document.getElementById('polar-plot-save')!.click();
      document.getElementById('polar-plot-copy')!.click();
      document.getElementById('polar-plot-prev')!.click();
      document.getElementById('polar-plot-next')!.click();

      expect(save).toHaveBeenCalledTimes(1);
      expect(copy).toHaveBeenCalledTimes(1);
      expect(step).toHaveBeenNthCalledWith(1, -1);
      expect(step).toHaveBeenNthCalledWith(2, 1);

      const select = document.getElementById('polar-plot-size') as HTMLSelectElement;

      select.value = 'wide';
      select.dispatchEvent(new Event('change'));
      expect(p().selectedSizeId_).toBe('wide');
    });
  });

  describe('addHtml with absent controls', () => {
    afterEach(() => {
      getElMock.missing = false;
    });

    it('binds nothing and falls back to the document body for the select styling', () => {
      getElMock.missing = true;
      const save = vi.spyOn(plugin as never, 'saveImage_' as never).mockImplementation(() => undefined);

      expect(() => EventBus.getInstance().emit(EventBusEvent.uiManagerFinal)).not.toThrow();
      document.getElementById('polar-plot-save')!.click();

      expect(save).toHaveBeenCalledTimes(1);
    });
  });

  describe('addJs listeners', () => {
    it('reschedules the plot on time changes only while the menu is open', () => {
      const schedule = vi.spyOn(plugin as never, 'scheduleUpdate_' as never).mockImplementation(() => undefined);

      p().isMenuButtonActive = false;
      EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);
      expect(schedule).not.toHaveBeenCalled();

      p().isMenuButtonActive = true;
      EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);
      expect(schedule).toHaveBeenCalled();
    });

    it('enables the icon when a satellite is selected with a sensor, and refreshes an open plot', () => {
      const schedule = vi.spyOn(plugin as never, 'scheduleUpdate_' as never).mockImplementation(() => undefined);

      vi.spyOn(sensorManager(), 'isSensorSelected').mockReturnValue(true);
      p().isMenuButtonActive = true;
      EventBus.getInstance().emit(EventBusEvent.selectSatData, { isSatellite: () => true } as never, 1);

      expect(p().isIconDisabled).toBe(false);
      expect(document.getElementById(plugin.bottomIconElementName)?.classList.contains('bmenu-item-disabled')).toBe(false);
      expect(schedule).toHaveBeenCalled();
    });

    it('does not refresh a closed plot when a satellite is selected', () => {
      const schedule = vi.spyOn(plugin as never, 'scheduleUpdate_' as never).mockImplementation(() => undefined);

      vi.spyOn(sensorManager(), 'isSensorSelected').mockReturnValue(true);
      p().isMenuButtonActive = false;
      EventBus.getInstance().emit(EventBusEvent.selectSatData, { isSatellite: () => true } as never, 1);

      expect(schedule).not.toHaveBeenCalled();
    });

    it('disables the icon when the selection is not a satellite or no sensor is selected', () => {
      vi.spyOn(sensorManager(), 'isSensorSelected').mockReturnValue(true);
      EventBus.getInstance().emit(EventBusEvent.selectSatData, { isSatellite: () => false } as never, 1);
      expect(p().isIconDisabled).toBe(true);
      expect(document.getElementById(plugin.bottomIconElementName)?.classList.contains('bmenu-item-disabled')).toBe(true);

      p().isIconDisabled = false;
      vi.spyOn(sensorManager(), 'isSensorSelected').mockReturnValue(false);
      EventBus.getInstance().emit(EventBusEvent.selectSatData, { isSatellite: () => true } as never, 1);
      expect(p().isIconDisabled).toBe(true);
    });
  });

  describe('emitActionUsed_', () => {
    const setup = (sensor: unknown, sat: unknown, passes: PolarPass[] = [fakePass()]) => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue(sensor as never);
      mockSelection({ getSelectedSat: () => sat });
      p().passes_ = passes;
      p().lastActionKey_ = '';

      return vi.spyOn(EventBus.getInstance(), 'emit');
    };

    it('emits once per satellite and sensor pair', () => {
      const emit = setup({ objName: 'EGLIN' }, { id: 7 });

      p().emitActionUsed_();
      p().emitActionUsed_();

      const calls = emit.mock.calls.filter((c) => c[0] === EventBusEvent.pluginActionUsed);

      expect(calls).toHaveLength(1);
      expect(calls[0].slice(1)).toEqual(['PolarPlotPlugin', { satId: 7, sensorId: 'EGLIN' }]);
    });

    it('emits again when the satellite changes', () => {
      const emit = setup({ name: 'Fylingdales' }, { id: 7 });

      p().emitActionUsed_();
      mockSelection({ getSelectedSat: () => ({ id: 8 }) });
      p().emitActionUsed_();

      expect(emit.mock.calls.filter((c) => c[0] === EventBusEvent.pluginActionUsed)).toHaveLength(2);
    });

    it.each([
      ['there are no passes', { name: 'S' }, { id: 1 }, [] as PolarPass[]],
      ['the sensor has no name', {}, { id: 1 }, [fakePass()]],
      ['no sensor is selected', null, { id: 1 }, [fakePass()]],
      ['no satellite is selected', { name: 'S' }, null, [fakePass()]],
    ])('does not emit when %s', (_label, sensor, sat, passes) => {
      const emit = setup(sensor, sat, passes);

      p().emitActionUsed_();

      expect(emit.mock.calls.filter((c) => c[0] === EventBusEvent.pluginActionUsed)).toHaveLength(0);
    });
  });

  describe('computePasses_', () => {
    const goodSensor = { isSensor: () => true, maxRng: 5000, minRng: 0 };
    const goodSat = { isSatellite: () => true, perigee: 400, apogee: 800, sccNum: '25544' };
    const arrange = (sensor: unknown, sat: unknown) => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue(sensor as never);
      mockSelection({ getSelectedSat: () => sat });
    };

    it('returns nothing without a sensor', () => {
      arrange(null, goodSat);
      expect(p().computePasses_()).toEqual([]);
    });

    it('returns nothing when the selection is not a satellite', () => {
      arrange(goodSensor, { isSatellite: () => false });
      expect(p().computePasses_()).toEqual([]);
    });

    it('rejects a satellite whose perigee is above the sensor range', () => {
      const calc = vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec');

      arrange({ ...goodSensor, maxRng: 300 }, goodSat);

      expect(p().computePasses_()).toEqual([]);
      expect(calc).not.toHaveBeenCalled();
    });

    it('rejects a satellite whose apogee is below the minimum range', () => {
      const calc = vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec');

      arrange({ ...goodSensor, minRng: 900 }, goodSat);

      expect(p().computePasses_()).toEqual([]);
      expect(calc).not.toHaveBeenCalled();
    });

    it('returns nothing when the satrec cannot be built', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockImplementation(() => {
        throw new Error('decayed');
      });
      arrange(goodSensor, goodSat);

      expect(p().computePasses_()).toEqual([]);
    });

    it('searches for passes in the configured window when the satellite can reach the sensor', () => {
      const calc = vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockReturnValue({ satnum: '25544' } as never);

      arrange(goodSensor, goodSat);
      const found = [fakePass()];

      findPolarPassesMock.mockReturnValue(found);
      const passes = p().computePasses_();

      expect(calc).toHaveBeenCalledWith(goodSat);
      expect(findPolarPassesMock).toHaveBeenCalledWith(
        '25544',
        { satnum: '25544' },
        goodSensor,
        expect.objectContaining({ getRae: expect.any(Function) }),
        expect.objectContaining({ windowDays: expect.any(Number), maxPasses: expect.any(Number) })
      );
      expect(passes).toBe(found);
    });
  });

  describe('maskOption_', () => {
    const mask = () => (PolarPlotPlugin as any).maskOption_();

    it('is undefined without a sensor, without a mask method or with an unmasked sensor', () => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue(null as never);
      expect(mask()).toBeUndefined();

      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue({ isSensor: () => true } as never);
      expect(mask()).toBeUndefined();

      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue({ isSensor: () => true, hasElevationMask: () => false } as never);
      expect(mask()).toBeUndefined();
    });

    it('returns the mask elevation lookup for a masked sensor, defaulting a gap to zero', () => {
      const getMaskElevationAt = vi.fn((az: number) => (az < 180 ? 12 : null));

      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue({ isSensor: () => true, hasElevationMask: () => true, getMaskElevationAt } as never);
      const fn = mask();

      expect(fn(90)).toBe(12);
      expect(fn(270)).toBe(0);
    });
  });

  describe('buildLabels_', () => {
    it('labels a single pass without a pass counter', () => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue({ name: 'Cobra Dane' } as never);

      const labels = p().buildLabels_({ sccNum: '25544' }, [fakePass()], 0);

      expect(labels.sensorName).toBe('Cobra Dane');
      expect(labels.satLabel).toContain('25544');
      expect(labels.passLabel).toBeUndefined();
    });

    it('numbers each pass when there are several', () => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue({ name: 'Cobra Dane' } as never);

      const labels = p().buildLabels_({ sccNum: '25544' }, [fakePass(), fakePass(), fakePass()], 1);

      expect(labels.passLabel).toContain('2');
      expect(labels.passLabel).toContain('3');
    });

    it('falls back when there is no sensor or satellite', () => {
      vi.spyOn(sensorManager(), 'getSensor').mockReturnValue(null as never);

      const labels = p().buildLabels_(null, [], 0);

      expect(labels.sensorName).toBeTruthy();
      expect(labels.satLabel).not.toContain('{sccNum}');
    });
  });

  describe('updateNavButtons_', () => {
    const prev = () => document.getElementById('polar-plot-prev') as HTMLButtonElement;
    const next = () => document.getElementById('polar-plot-next') as HTMLButtonElement;

    it('hides both buttons for a single pass', () => {
      p().passes_ = [fakePass()];
      p().currentIndex_ = 0;
      p().updateNavButtons_();

      expect(prev().style.display).toBe('none');
      expect(next().style.display).toBe('none');
    });

    it('disables previous on the first pass and next on the last', () => {
      p().passes_ = [fakePass(), fakePass(), fakePass()];
      p().currentIndex_ = 0;
      p().updateNavButtons_();
      expect(prev().style.display).toBe('');
      expect(prev().disabled).toBe(true);
      expect(next().disabled).toBe(false);

      p().currentIndex_ = 2;
      p().updateNavButtons_();
      expect(prev().disabled).toBe(false);
      expect(next().disabled).toBe(true);
    });
  });

  describe('renderPassToCanvas_', () => {
    const labels = { sensorName: 'S', satLabel: 'Sat', passLabel: undefined };

    it('returns null when the canvas has no 2D context', () => {
      stubCanvas(null);

      expect(p().renderPassToCanvas_(fakePass(), labels, 200, 100)).toBeNull();
    });

    it('draws the chart with the watermark and logo into a canvas of the requested size', () => {
      const ctx = makeCtx();

      stubCanvas(ctx);
      settingsManager.copyrightOveride = false;

      const canvas = p().renderPassToCanvas_(fakePass(), labels, 200, 100) as HTMLCanvasElement;

      expect(canvas.width).toBe(200);
      expect(canvas.height).toBe(100);
      expect(ctx.fillText).toHaveBeenCalledWith(expect.stringContaining('keeptrack.space'), expect.anything(), expect.anything());
    });

    it('omits the watermark when the copyright override is set', () => {
      const ctx = makeCtx();

      stubCanvas(ctx);
      settingsManager.copyrightOveride = true;

      const canvas = p().renderPassToCanvas_(fakePass(), labels, 200, 100);

      expect(canvas).not.toBeNull();
      expect(ctx.fillText).not.toHaveBeenCalledWith(expect.stringContaining('keeptrack.space'), expect.anything(), expect.anything());
      settingsManager.copyrightOveride = false;
    });
  });

  describe('copyImage_', () => {
    const toast = () => vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
    const fakeCanvas = (blob: Blob | null) => ({ toBlob: (cb: (b: Blob | null) => void) => cb(blob) });
    const flush = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };

    beforeEach(() => {
      vi.stubGlobal(
        'ClipboardItem',
        class {
          constructor(public items: unknown) {}
        }
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('does nothing when there is no pass to render', () => {
      const write = vi.fn();

      Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
      p().passes_ = [];
      p().copyImage_();

      expect(write).not.toHaveBeenCalled();
    });

    it('does nothing when the clipboard cannot write images', () => {
      const canvas = fakeCanvas(new Blob(['x']));
      const toBlob = vi.spyOn(canvas, 'toBlob');

      vi.spyOn(plugin as never, 'renderExportCanvas_' as never).mockReturnValue(canvas as never);
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      p().copyImage_();

      expect(toBlob).not.toHaveBeenCalled();
    });

    it('does nothing when ClipboardItem is unavailable', () => {
      vi.unstubAllGlobals();
      vi.stubGlobal('ClipboardItem', undefined);
      const canvas = fakeCanvas(new Blob(['x']));
      const toBlob = vi.spyOn(canvas, 'toBlob');

      vi.spyOn(plugin as never, 'renderExportCanvas_' as never).mockReturnValue(canvas as never);
      Object.defineProperty(navigator, 'clipboard', { value: { write: vi.fn() }, configurable: true });
      p().copyImage_();

      expect(toBlob).not.toHaveBeenCalled();
    });

    it('ignores a failed blob conversion', () => {
      const write = vi.fn();

      vi.spyOn(plugin as never, 'renderExportCanvas_' as never).mockReturnValue(fakeCanvas(null) as never);
      Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
      p().copyImage_();

      expect(write).not.toHaveBeenCalled();
    });

    it('toasts success after the image is written', async () => {
      const toastSpy = toast();
      const write = vi.fn().mockResolvedValue(undefined);

      vi.spyOn(plugin as never, 'renderExportCanvas_' as never).mockReturnValue(fakeCanvas(new Blob(['x'])) as never);
      Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
      p().copyImage_();
      await flush();

      expect(write).toHaveBeenCalledTimes(1);
      expect(toastSpy).toHaveBeenCalledWith(expect.any(String), ToastMsgType.normal, false, undefined);
    });

    it('toasts a caution when the clipboard write is rejected', async () => {
      const toastSpy = toast();
      const write = vi.fn().mockRejectedValue(new Error('denied'));

      vi.spyOn(plugin as never, 'renderExportCanvas_' as never).mockReturnValue(fakeCanvas(new Blob(['x'])) as never);
      Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
      p().copyImage_();
      await flush();

      expect(toastSpy).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution, false, undefined);
    });
  });
});
