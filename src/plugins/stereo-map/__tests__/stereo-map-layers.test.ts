/* eslint-disable dot-notation */
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { StereoMap } from '@app/plugins/stereo-map/stereo-map';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/** The map size and last redraw time live on the plugin (moved out of settingsManager), so tests set them there. */
const mapState = StereoMap as unknown as { mapWidth_: number; mapHeight_: number; lastMapUpdateTime_: number };

const makeCtx = () => ({
  drawImage: vi.fn(),
  fillText: vi.fn(),
  measureText: vi.fn(() => ({ width: 10 })),
  font: '',
  fillStyle: '',
  globalAlpha: 1,
});

const loadedImage = (img: HTMLImageElement, loaded: boolean) => {
  Object.defineProperty(img, 'complete', { configurable: true, value: loaded });
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: loaded ? 10 : 0 });
  Object.defineProperty(img, 'width', { configurable: true, value: 20 });
  Object.defineProperty(img, 'height', { configurable: true, value: 10 });
};

describe('StereoMap legend, watermark and earth layer', () => {
  let plugin: StereoMap;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let ctx: ReturnType<typeof makeCtx>;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    mapState.mapWidth_ = 1000;
    mapState.mapHeight_ = 500;
    settingsManager.classificationStr = '';
    settingsManager.copyrightOveride = false;
    settingsManager.isShowSecondaryLogo = false;
    plugin = new StereoMap();
    websiteInit(plugin);
    ctx = makeCtx();
    p().canvas_.getContext = vi.fn(() => ctx);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.copyrightOveride = false;
    settingsManager.isShowSecondaryLogo = false;
    settingsManager.classificationStr = '';
  });

  describe('clearMarkersUnderLegend_', () => {
    const addDot = (i: number, left: string, top: string) => {
      document.getElementById(`map-look${i}`)?.remove();
      document.body.insertAdjacentHTML('beforeend', `<img id="map-look${i}" style="left:${left};top:${top}" />`);
    };

    afterEach(() => {
      for (let i = 1; i <= 3; i++) {
        document.getElementById(`map-look${i}`)?.remove();
      }
    });

    it('hides markers under the legend box, clears markers outside it, and skips absent or unplaced dots', () => {
      addDot(1, '20px', '20px');
      addDot(2, '500px', '400px');
      addDot(3, '', '');
      const box = { left: 0, top: 0, right: 100, bottom: 100 };

      p().clearMarkersUnderLegend_(box);
      expect((document.getElementById('map-look1') as HTMLElement).style.visibility).toBe('hidden');
      expect((document.getElementById('map-look2') as HTMLElement).style.visibility).toBe('');
      expect((document.getElementById('map-look3') as HTMLElement).style.visibility).toBe('');
    });

    it('un-hides a marker once the legend moves away', () => {
      addDot(1, '20px', '20px');
      p().clearMarkersUnderLegend_({ left: 0, top: 0, right: 100, bottom: 100 });
      p().clearMarkersUnderLegend_({ left: 600, top: 300, right: 700, bottom: 400 });
      expect((document.getElementById('map-look1') as HTMLElement).style.visibility).toBe('');
    });
  });

  describe('addTextToMap_', () => {
    it('returns without drawing when there is no 2D context', () => {
      p().canvas_.getContext = vi.fn(() => null);
      expect(() => p().addTextToMap_()).not.toThrow();
      expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('draws the primary logo in the bottom-right when it has loaded', () => {
      loadedImage(p().logo_, true);
      p().addTextToMap_();
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
      expect(ctx.drawImage.mock.calls[0][0]).toBe(p().logo_);
    });

    it('draws both logos side by side when the secondary logo is enabled and loaded', () => {
      loadedImage(p().logo_, true);
      loadedImage(p().secondaryLogo_, true);
      settingsManager.isShowSecondaryLogo = true;
      p().addTextToMap_();
      expect(ctx.drawImage).toHaveBeenCalledTimes(2);
      expect(ctx.drawImage.mock.calls[0][0]).toBe(p().secondaryLogo_);
      expect(ctx.drawImage.mock.calls[1][0]).toBe(p().logo_);
    });

    it('falls back to the primary logo when the secondary logo has not loaded', () => {
      loadedImage(p().logo_, true);
      loadedImage(p().secondaryLogo_, false);
      settingsManager.isShowSecondaryLogo = true;
      p().addTextToMap_();
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    });

    it('draws no logo when the copyright override is set or the logo is not loaded', () => {
      loadedImage(p().logo_, true);
      settingsManager.copyrightOveride = true;
      p().addTextToMap_();
      loadedImage(p().logo_, false);
      settingsManager.copyrightOveride = false;
      p().addTextToMap_();
      expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('prints a valid classification banner top and bottom', () => {
      settingsManager.classificationStr = 'Unclassified//FOUO';
      p().addTextToMap_();
      expect(ctx.fillText).toHaveBeenCalledTimes(2);
      expect(ctx.fillText.mock.calls[0][0]).toBe('Unclassified//FOUO');
    });

    it('prints nothing for an unknown classification', () => {
      settingsManager.classificationStr = 'not a classification';
      p().addTextToMap_();
      expect(ctx.fillText).not.toHaveBeenCalled();
    });
  });

  describe('drawEarthLayer_', () => {
    let warn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      warn.mockClear();
    });

    it('requests the texture when the source differs and draws it on load', () => {
      p().earthImg_.src = '';
      p().drawEarthLayer_();
      expect(p().earthImg_.src).toContain('earthmap');
      p().earthImg_.onload();
      expect(ctx.drawImage).toHaveBeenCalledWith(p().earthImg_, 0, 0, mapState.mapWidth_, mapState.mapHeight_);
    });

    it('warns when drawing after the load throws, and when the load fails', () => {
      p().earthImg_.src = '';
      p().drawEarthLayer_();
      ctx.drawImage.mockImplementation(() => {
        throw new Error('bad canvas');
      });
      p().earthImg_.onload();
      p().earthImg_.onerror();
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('draws the cached image directly once it is complete', () => {
      p().earthImg_.src = '';
      p().drawEarthLayer_();
      loadedImage(p().earthImg_, true);
      ctx.drawImage.mockClear();
      p().drawEarthLayer_();
      expect(ctx.drawImage).toHaveBeenCalledWith(p().earthImg_, 0, 0, mapState.mapWidth_, mapState.mapHeight_);
    });

    it('warns when drawing the cached image throws', () => {
      p().earthImg_.src = '';
      p().drawEarthLayer_();
      loadedImage(p().earthImg_, true);
      ctx.drawImage.mockImplementation(() => {
        throw new Error('tainted');
      });
      p().drawEarthLayer_();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('does nothing while the cached image is still loading', () => {
      p().earthImg_.src = '';
      p().drawEarthLayer_();
      loadedImage(p().earthImg_, false);
      ctx.drawImage.mockClear();
      p().drawEarthLayer_();
      expect(ctx.drawImage).not.toHaveBeenCalled();
    });
  });
});
