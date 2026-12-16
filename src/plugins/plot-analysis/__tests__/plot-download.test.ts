/* eslint-disable dot-notation */
import { PlotWatermark } from '@app/plugins/plot-analysis/plot-download';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

type FakeImg = { complete: boolean; naturalWidth: number; width: number; height: number; src: string; onload?: () => void };

const stubImages = (logoLoaded: boolean, secondaryLoaded: boolean) => {
  const made: FakeImg[] = [];

  vi.stubGlobal(
    'Image',
    class {
      complete = false;
      naturalWidth = 0;
      width = 200;
      height = 100;
      src = '';
      onload?: () => void;
      constructor() {
        made.push(this as unknown as FakeImg);
      }
    }
  );

  return {
    made,
    apply: () => {
      made[0].complete = logoLoaded;
      made[0].naturalWidth = logoLoaded ? 200 : 0;
      made[1].complete = secondaryLoaded;
      made[1].naturalWidth = secondaryLoaded ? 100 : 0;
    },
  };
};

const makeCtx = () => ({
  drawImage: vi.fn(),
  fillText: vi.fn(),
  strokeText: vi.fn(),
  measureText: vi.fn(() => ({ width: 10 })),
  save: vi.fn(),
  restore: vi.fn(),
});

describe('PlotWatermark', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.installDirectory = '/';
    settingsManager.copyrightOveride = false;
    settingsManager.isShowSecondaryLogo = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('draws only the primary logo at the padded corner, sized from the canvas height', () => {
    const imgs = stubImages(true, false);
    const wm = new PlotWatermark();

    imgs.apply();
    const ctx = makeCtx();

    wm['drawWatermark_'](ctx as never, 1000);

    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.drawImage).toHaveBeenCalledWith(imgs.made[0], 40, 50, 120, 60);
  });

  it('enforces the minimum logo height on small charts', () => {
    const imgs = stubImages(true, false);
    const wm = new PlotWatermark();

    imgs.apply();
    const ctx = makeCtx();

    wm['drawWatermark_'](ctx as never, 100);

    expect(ctx.drawImage).toHaveBeenCalledWith(imgs.made[0], 40, 50, 80, 40);
  });

  it('draws the secondary logo first and the primary after it when enabled', () => {
    settingsManager.isShowSecondaryLogo = true;
    const imgs = stubImages(true, true);
    const wm = new PlotWatermark();

    imgs.apply();
    const ctx = makeCtx();

    wm['drawWatermark_'](ctx as never, 1000);

    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    expect(ctx.drawImage.mock.calls[0][0]).toBe(imgs.made[1]);
    expect(ctx.drawImage.mock.calls[1][0]).toBe(imgs.made[0]);
    expect(ctx.drawImage.mock.calls[1][1]).toBe(40 + 120 + 40);
  });

  it('draws nothing when the logo has not loaded or the copyright override is on', () => {
    const imgs = stubImages(false, false);
    const wm = new PlotWatermark();

    imgs.apply();
    const ctx = makeCtx();

    wm['drawWatermark_'](ctx as never, 1000);
    expect(ctx.drawImage).not.toHaveBeenCalled();

    imgs.made[0].complete = true;
    imgs.made[0].naturalWidth = 200;
    settingsManager.copyrightOveride = true;
    wm['drawWatermark_'](ctx as never, 1000);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('download renders the chart, stamps it and clicks a link with the filename', () => {
    const imgs = stubImages(true, false);
    const wm = new PlotWatermark();

    imgs.apply();
    const ctx = makeCtx();
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => ctx), toDataURL: vi.fn(() => 'data:image/png;base64,AA') };
    const link = { download: '', href: '', click: vi.fn() };

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? canvas : link)) as never);
    const chart = { getDataURL: vi.fn(() => 'data:chart') };

    wm.download(chart as never, 'plot.png');
    const chartImg = imgs.made[2];

    expect(chartImg.src).toBe('data:chart');
    chartImg.onload?.();

    expect(canvas.width).toBe(200);
    expect(ctx.drawImage.mock.calls[0][0]).toBe(chartImg);
    expect(link.download).toBe('plot.png');
    expect(link.href).toBe('data:image/png;base64,AA');
    expect(link.click).toHaveBeenCalledTimes(1);
  });

  it('download does nothing further when no 2d context is available', () => {
    const imgs = stubImages(true, false);
    const wm = new PlotWatermark();

    imgs.apply();
    const link = { download: '', href: '', click: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => null), toDataURL: vi.fn() };

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? canvas : link)) as never);
    wm.download({ getDataURL: () => 'x' } as never, 'p.png');
    imgs.made[2].onload?.();

    expect(link.click).not.toHaveBeenCalled();
  });
});
