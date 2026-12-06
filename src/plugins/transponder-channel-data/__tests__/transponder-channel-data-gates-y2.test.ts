import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TransponderChannelData } from '@app/plugins/transponder-channel-data/transponder-channel-data';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('TransponderChannelData gates y2', () => {
  let plugin: TransponderChannelData;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let load: ReturnType<typeof vi.fn>;

  const withSelected = (obj: unknown) => {
    const real = PluginRegistry.getPluginById.bind(PluginRegistry);

    vi.spyOn(PluginRegistry, 'getPluginById').mockImplementation(((ctor: unknown) => (ctor === 'SelectSatManager' ? { primarySatObj: obj } : real(ctor as never))) as never);
  };
  const channelSat = (id = 5) => ({ id, isSatellite: () => true, sccNum: '00001' });

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new TransponderChannelData();
    websiteInit(plugin);
    load = vi.fn();
    p().loadChannelData_ = load;
    p().satsWithChannels_ = ['00001'];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onBottomIconClick', () => {
    it('warns when nothing is selected', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      withSelected(null);
      plugin.onBottomIconClick();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(load).not.toHaveBeenCalled();
    });

    it.each([
      ['an id of -1', { id: -1, isSatellite: () => true, sccNum: '00001' }],
      ['a non-satellite', { id: 3, isSatellite: () => false, sccNum: '00001' }],
      ['a satellite without channels', { id: 3, isSatellite: () => true, sccNum: '99999' }],
    ])('warns for %s', (_name, obj) => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      withSelected(obj);
      plugin.onBottomIconClick();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(load).not.toHaveBeenCalled();
    });

    it('does not load while the menu is closed', () => {
      withSelected(channelSat());
      p().isMenuButtonActive = false;

      plugin.onBottomIconClick();

      expect(load).not.toHaveBeenCalled();
    });

    it('loads the channel data when the menu is open', () => {
      withSelected(channelSat());
      p().isMenuButtonActive = true;

      plugin.onBottomIconClick();

      expect(load).toHaveBeenCalledTimes(1);
    });
  });

  describe('addJs selectSatData', () => {
    let invalidate: ReturnType<typeof vi.fn>;
    let disable: ReturnType<typeof vi.fn>;
    let enable: ReturnType<typeof vi.fn>;
    let close: ReturnType<typeof vi.fn>;
    const select = (obj: unknown) => EventBus.getInstance().emit(EventBusEvent.selectSatData, obj as never, 0);

    beforeEach(() => {
      invalidate = vi.fn();
      disable = vi.fn();
      enable = vi.fn();
      close = vi.fn();
      p().invalidateRequest_ = invalidate;
      p().setBottomIconToDisabled = disable;
      p().setBottomIconToEnabled = enable;
      p().closeSideMenu = close;
    });

    it('invalidates, closes an open menu and disables the icon for a satellite without channels', () => {
      p().isMenuButtonActive = true;

      select({ id: 3, isSatellite: () => true, sccNum: '99999' });

      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(disable).toHaveBeenCalledTimes(1);
    });

    it('does not close a menu that is already closed', () => {
      p().isMenuButtonActive = false;

      select(null);

      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(close).not.toHaveBeenCalled();
      expect(disable).toHaveBeenCalledTimes(1);
    });

    it('enables the icon and loads data for a new satellite while the menu is open', () => {
      p().isMenuButtonActive = true;
      p().lastLoadedSat_ = 1;

      select(channelSat(5));

      expect(enable).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledTimes(1);
    });

    it('does not reload data for the satellite that is already loaded', () => {
      p().isMenuButtonActive = true;
      p().lastLoadedSat_ = 5;

      select(channelSat(5));

      expect(enable).toHaveBeenCalledTimes(1);
      expect(load).not.toHaveBeenCalled();
    });

    it('does not load data when the menu is closed', () => {
      p().isMenuButtonActive = false;

      select(channelSat(5));

      expect(load).not.toHaveBeenCalled();
    });
  });

  describe('uiManagerFinal_', () => {
    const fire = () => p().uiManagerFinal_();
    const clearUi = () => document.querySelectorAll('[id^="TransponderChannelData-"]').forEach((el) => el.remove());
    const stubUi = () => {
      clearUi();
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div id="TransponderChannelData-menu"></div>
         <input id="TransponderChannelData-filter" />
         <button id="TransponderChannelData-retry"></button>
         <button id="TransponderChannelData-export-xlsx"></button>
         <button id="TransponderChannelData-export-csv"></button>
         <table id="TransponderChannelData-table"><thead><tr><th data-sort-key="tvchannel"><span id="y2-inner">c</span></th><th id="y2-plain">x</th></tr></thead></table>`
      );
    };

    afterEach(() => {
      document.querySelectorAll('[id^="TransponderChannelData-"]').forEach((el) => el.remove());
    });

    it('wires filter, retry, export buttons and header sorting', () => {
      stubUi();
      const render = vi.fn();
      const exportData = vi.fn();
      const toggle = vi.fn();

      p().renderTable_ = render;
      p().exportData_ = exportData;
      p().toggleSort_ = toggle;
      fire();

      expect(document.getElementById('TransponderChannelData-menu')!.classList.contains('kt-ui-v13')).toBe(true);

      const filter = document.getElementById('TransponderChannelData-filter') as HTMLInputElement;

      filter.value = 'bbc';
      filter.dispatchEvent(new Event('input'));
      expect(p().filterQuery_).toBe('bbc');
      expect(render).toHaveBeenCalledTimes(1);

      document.getElementById('TransponderChannelData-retry')!.click();
      expect(load).toHaveBeenCalledTimes(1);

      document.getElementById('TransponderChannelData-export-xlsx')!.click();
      document.getElementById('TransponderChannelData-export-csv')!.click();
      expect(exportData).toHaveBeenNthCalledWith(1, 'xlsx');
      expect(exportData).toHaveBeenNthCalledWith(2, 'csv');

      document.getElementById('y2-inner')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.getElementById('y2-plain')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(toggle).toHaveBeenCalledTimes(1);
      expect(toggle).toHaveBeenCalledWith('tvchannel');
    });

    it('tolerates a menu that has no elements yet', () => {
      clearUi();
      fire();

      expect(document.getElementById('TransponderChannelData-menu')).toBeNull();
    });
  });
});
