/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive a private static reader. */
import { LayersManager } from '@app/app/ui/layers-manager';
import { LayersPopupBox } from '@app/app/ui/layers-popup-box';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const rect = (left: number, width: number, height: number) => ({ left, width, height, top: 0, right: left + width, bottom: height, x: left, y: 0, toJSON: () => ({}) });

describe('LayersPopupBox gates y2', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    const root = KeepTrack.getInstance().containerRoot;

    root.insertAdjacentHTML('beforeend', '<div id="canvas-holder"></div><a><img id="layers-menu-icon" /></a>');
    ServiceLocator.getUiManager().layersManager = new LayersManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('sat-infobox')?.remove();
    document.getElementById('search-results')?.remove();
  });

  describe('readRightPanelsLeft_', () => {
    const addPanel = (id: string, box: ReturnType<typeof rect>, style = '') => {
      const el = document.createElement('div');

      el.id = id;
      el.setAttribute('style', style);
      KeepTrack.getInstance().containerRoot.appendChild(el);
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(box);

      return el;
    };

    it('returns the viewport width when no panel exists', () => {
      expect(LayersPopupBox['readRightPanelsLeft_']()).toBe(window.innerWidth);
    });

    it('returns the leftmost edge of the showing panels', () => {
      addPanel('sat-infobox', rect(700, 300, 400));
      addPanel('search-results', rect(500, 200, 300));

      expect(LayersPopupBox['readRightPanelsLeft_']()).toBe(500);
    });

    it('ignores empty and hidden panels', () => {
      addPanel('sat-infobox', rect(100, 0, 400));
      addPanel('search-results', rect(200, 300, 300), 'visibility:hidden');

      expect(LayersPopupBox['readRightPanelsLeft_']()).toBe(window.innerWidth);
    });
  });

  describe('onOpen', () => {
    it('shows the legend popup and forwards item clicks to the layers manager', () => {
      const click = vi.spyOn(ServiceLocator.getUiManager().layersManager, 'layersHoverMenuClick').mockImplementation(() => undefined);
      const change = vi.spyOn(LayersManager, 'change').mockImplementation(() => undefined);
      const box = new LayersPopupBox();

      box.open();
      const popup = getEl('layers-hover-menu-popup')!;

      expect(change).toHaveBeenCalledWith(settingsManager.currentLayer);
      expect(popup.style.display).not.toBe('none');

      popup.insertAdjacentHTML('beforeend', '<span class="layers-box layers-satGEO-box"></span><span class="plain"></span>');
      popup.querySelector('.layers-satGEO-box')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      popup.querySelector('.plain')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(click).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledWith('layers-satGEO-box');
    });
  });
});
