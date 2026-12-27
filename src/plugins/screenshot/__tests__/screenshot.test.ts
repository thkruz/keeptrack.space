import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrack } from '@app/keeptrack';
import { Screenshot } from '@app/plugins/screenshot/screenshot';
import { setupDefaultHtml, setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginMenuButtonTests, standardPluginRmbTests, standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

describe('Screenshot', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(Screenshot, 'Screenshot');
});

describe('Screenshot_class', () => {
  let screenshotPlugin: Screenshot;

  beforeEach(() => {
    setupDefaultHtml();
    screenshotPlugin = new Screenshot();
  });

  standardPluginSuite(Screenshot, 'Screenshot');
  standardPluginMenuButtonTests(Screenshot, 'Screenshot');
  standardPluginRmbTests(Screenshot, 'Screenshot');

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // test if the screenshot can be taken
  it('should take a screenshot', () => {
    KeepTrack.getInstance().containerRoot.appendChild = vi.fn();
    // Use spyOn (auto-restored in afterEach) so the createElement override doesn't leak to other suites.
    vi.spyOn(document, 'createElement').mockImplementation((() => ({
      click: vi.fn(),
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        fillText: vi.fn(),
        strokeText: vi.fn(),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        measureText: vi.fn(() => ({ width: 0 })),
      })),
      toDataURL: vi.fn(() => 'data:image/png;base64,'),
      parentNode: {
        removeChild: vi.fn(),
      },
    })) as unknown as typeof document.createElement);
    expect(() => screenshotPlugin.takeScreenShot()).not.toThrow();
  });
});

const mockCtx = () =>
  ({
    drawImage: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    textBaseline: '',
    font: '',
    globalAlpha: 1,
    fillStyle: '',
  }) as unknown as CanvasRenderingContext2D;

describe('Screenshot behavior', () => {
  let plugin: Screenshot;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const priv = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new Screenshot();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (HTMLCanvasElement.prototype as any).toDataURL;
  });

  it('exports without a broken logo', () => {
    const ctx = mockCtx();

    expect(() => plugin.logo.onerror?.(new Event('error'))).not.toThrow();
    priv().drawLogo_(ctx, 1920, 1080);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('onContextMenuAction takes a 4k shot for the single Save Image item and ignores others', () => {
    const spy = vi.spyOn(plugin, 'saveHiResPhoto').mockImplementation(() => undefined);

    ['save-rmb', 'unknown-rmb'].forEach((id) => {
      plugin.onContextMenuAction(id);
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('4k');
  });

  it('command palette commands trigger hi-res capture', () => {
    const spy = vi.spyOn(plugin, 'saveHiResPhoto').mockImplementation(() => undefined);

    plugin.getCommandPaletteCommands().forEach((c) => {
      c.callback();
    });

    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('saveHiResPhoto sets dimensions per resolution and ignores unknown ones', () => {
    plugin.saveHiResPhoto('hd');
    expect(settingsManager.hiResWidth).toBe(1920);
    plugin.saveHiResPhoto('8k');
    expect(settingsManager.hiResWidth).toBe(7680);
    expect(() => plugin.saveHiResPhoto('weird')).not.toThrow();
  });

  it('waits for smoothed edges to settle at the photo size, and not when smoothing is off', () => {
    const saved = settingsManager.temporalAntialiasing;
    const shot = vi.spyOn(plugin, 'takeScreenShot').mockImplementation(() => {
      priv().queuedScreenshot_ = false;
    });
    const framesFor = (mode: 'off' | 'quality') => {
      settingsManager.temporalAntialiasing = mode;
      plugin.saveHiResPhoto('4k');
      let frames = 0;

      while (priv().queuedScreenshot_ && frames < 100) {
        EventBus.getInstance().emit(EventBusEvent.endOfDraw);
        frames++;
      }

      return frames;
    };

    plugin.addJs();
    expect(framesFor('quality')).toBe(16);
    expect(framesFor('off')).toBe(1);
    expect(shot).toHaveBeenCalledTimes(2);
    settingsManager.temporalAntialiasing = saved;
  });

  it('addJs queues a screenshot on endOfDraw', () => {
    plugin.addJs();
    const spy = vi.spyOn(plugin, 'takeScreenShot').mockImplementation(() => undefined);

    priv().queuedScreenshot_ = true;
    EventBus.getInstance().emit(EventBusEvent.altCanvasResize);
    EventBus.getInstance().emit(EventBusEvent.endOfDraw);

    expect(spy).toHaveBeenCalled();
  });

  it('watermarkedDataUrl_ warns and returns empty when no 2D context is available', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const canvas = document.createElement('canvas');

    canvas.width = 100;
    canvas.height = 100;
    ServiceLocator.getRenderer().domElement = canvas;

    expect(priv().watermarkedDataUrl_()).toBe('');
  });

  it.each([false, true])('adds only the primary logo at bottom right after cropping (square=%s)', (square) => {
    const ctx = mockCtx();
    const fakeCanvas = () => ({
      width: 0,
      height: 0,
      getContext: () => ctx,
      toDataURL: () => 'data:image/png;base64,AAA',
      parentNode: { removeChild: vi.fn() },
    });

    vi.spyOn(document, 'createElement').mockImplementation(fakeCanvas as unknown as typeof document.createElement);
    KeepTrack.getInstance().containerRoot.appendChild = vi.fn();
    ServiceLocator.getRenderer().domElement = { width: 3840, height: 2160 } as HTMLCanvasElement;
    EventBus.getInstance().methods.screenshotShouldCropSquare = () => square;
    settingsManager.isShowSecondaryLogo = true;
    settingsManager.classificationStr = 'Unclassified';
    plugin.logo = { naturalWidth: 100, naturalHeight: 50 } as HTMLImageElement;

    expect(priv().watermarkedDataUrl_()).toContain('data:');
    expect(ctx.drawImage).toHaveBeenCalledTimes(square ? 3 : 2);
    expect(ctx.drawImage).toHaveBeenLastCalledWith(plugin.logo, (square ? 2160 : 3840) - 450, 1910, 400, 200);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(ctx.strokeText).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();
    expect(ctx.strokeRect).not.toHaveBeenCalled();
  });
});
