/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private SatelliteFov members. */

import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { SatelliteFov } from '@app/plugins/satellite-fov/satellite-fov';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('SatelliteFov gates y2', () => {
  let plugin: SatelliteFov;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new SatelliteFov();
    websiteInit(plugin);
  });

  afterEach(() => {
    document.getElementById('gates-y2-list')?.remove();
    vi.restoreAllMocks();
  });

  describe('readS2sColor_ defaults', () => {
    it('falls back to the default orange when the inputs are empty', () => {
      for (const id of ['red', 'green', 'blue', 'opacity']) {
        (getEl(`sat-fov-s2s-${id}`) as HTMLInputElement).value = '';
      }

      expect(p().readS2sColor_()).toEqual([1.0, 0.5, 0.0, 0.3]);
    });
  });

  describe('coneListClickHandler_ (delegated on the list container)', () => {
    const play = vi.fn();

    beforeEach(() => {
      play.mockClear();
      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div id="gates-y2-list">
          <div class="y2-cone" data-id="7"><span class="y2-label">name</span></div>
          <div class="y2-cone" data-id="0"><span class="y2-label">zero</span></div>
          <div class="y2-cone"><span class="y2-label">no id</span></div>
          <img class="y2-remove" data-id="4" data-target-id="9" />
          <img class="y2-remove" />
        </div>`
      );
    });

    const bind = (removeFn: (id: number, targetId: number) => void) =>
      document.getElementById('gates-y2-list')!.addEventListener('click', SatelliteFov['coneListClickHandler_']('.y2-remove', '.y2-cone', removeFn));

    it('removes by id and target id and plays the toggle-off sound', () => {
      const removeFn = vi.fn();

      bind(removeFn);
      document.querySelectorAll('.y2-remove')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(removeFn).toHaveBeenCalledWith(4, 9);
      expect(play).toHaveBeenCalledTimes(1);
    });

    it('ignores an icon that carries no source id (no cone has id -1)', () => {
      const removeFn = vi.fn();

      bind(removeFn);
      document.querySelectorAll('.y2-remove')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(removeFn).not.toHaveBeenCalled();
    });

    it('selects the row satellite when a nested element is clicked, including id 0', () => {
      const selectSat = vi.fn();

      mockSelection({ selectSat });
      bind(vi.fn());
      const labels = document.querySelectorAll('.y2-label');

      labels[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
      labels[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(selectSat).toHaveBeenNthCalledWith(1, 7);
      expect(selectSat).toHaveBeenNthCalledWith(2, 0);
    });

    it('ignores a click on a row without a valid id', () => {
      const selectSat = vi.fn();

      mockSelection({ selectSat });
      bind(vi.fn());
      document.querySelectorAll('.y2-label')[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(selectSat).not.toHaveBeenCalled();
    });
  });
});
