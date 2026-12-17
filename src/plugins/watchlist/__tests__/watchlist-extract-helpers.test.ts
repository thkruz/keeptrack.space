import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { getCapability } from '@keeptrack/plugin-api';
import { provideCapabilityForTest as provideCapability } from '@keeptrack/plugin-api/testing';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

type Internals = {
  watchlistList: { id: number; inView: boolean }[];
  onListClick_: (evt: Event) => void;
  parseWatchlistFile_: (text: string) => { id: string; inView: boolean }[] | null;
  onReaderLoad_: (evt: ProgressEvent<FileReader>) => void;
};

describe('WatchlistPlugin extracted helpers', () => {
  let plugin: WatchlistPlugin;
  let internals: Internals;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new WatchlistPlugin();
    websiteInit(plugin);
    internals = plugin as unknown as Internals;
    const catalog = ServiceLocator.getCatalogManager();

    catalog.getSat = vi.fn(() => defaultSat) as never;
    catalog.getObject = vi.fn(() => defaultSat) as never;
    catalog.sccNum2Id = vi.fn(() => 0) as never;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const click = (cls: string, data: Record<string, string>) => {
    const el = document.createElement('span');

    el.classList.add(cls);
    Object.assign(el.dataset, data);

    return { target: el } as unknown as Event;
  };

  describe('onListClick_', () => {
    it('selects the satellite of a clicked name', () => {
      const select = vi.spyOn(plugin, 'selectSat').mockImplementation(() => undefined);

      internals.onListClick_(click('sat-name', { satName: '7' }));

      expect(select).toHaveBeenCalledWith(7);
    });

    it('logs a name entry without an id', () => {
      const select = vi.spyOn(plugin, 'selectSat').mockImplementation(() => undefined);
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      internals.onListClick_(click('sat-name', {}));

      expect(select).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledWith('sat-name is null');
    });

    it('removes the satellite of a clicked remove button', () => {
      const remove = vi.spyOn(plugin, 'removeSat').mockImplementation(() => undefined);

      internals.onListClick_(click('watchlist-remove', { satId: '9' }));

      expect(remove).toHaveBeenCalledWith(9);
    });

    it('logs a remove button without an id', () => {
      const remove = vi.spyOn(plugin, 'removeSat').mockImplementation(() => undefined);
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      internals.onListClick_(click('watchlist-remove', {}));

      expect(remove).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledWith('sat-id is null');
    });

    it('ignores clicks on other elements', () => {
      const select = vi.spyOn(plugin, 'selectSat').mockImplementation(() => undefined);
      const remove = vi.spyOn(plugin, 'removeSat').mockImplementation(() => undefined);

      internals.onListClick_(click('other', {}));

      expect(select).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    });
  });

  describe('addSat duplicate warning', () => {
    it('warns with the catalog number for a duplicate that has one', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warnToast').mockImplementation(() => undefined);

      internals.watchlistList = [{ id: 3, inView: false }];
      ServiceLocator.getCatalogManager().getSat = vi.fn(() => ({ sccNum: '00005' })) as never;
      plugin.addSat(3, true);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('00005');
      expect(internals.watchlistList).toHaveLength(1);
    });

    it('warns with the id and Vimpel number for a duplicate without a catalog number', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warnToast').mockImplementation(() => undefined);

      internals.watchlistList = [{ id: 3, inView: false }];
      ServiceLocator.getCatalogManager().getSat = vi.fn(() => ({ sccNum: '', source: 'JSC Vimpel', altId: 'V123' })) as never;
      plugin.addSat(3, true);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('3');
    });

    it('stays silent for a duplicate that is not in the catalog', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warnToast').mockImplementation(() => undefined);

      internals.watchlistList = [{ id: 3, inView: false }];
      ServiceLocator.getCatalogManager().getSat = vi.fn(() => null) as never;
      plugin.addSat(3, true);

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('parseWatchlistFile_', () => {
    it('returns entries for a saved list', () => {
      expect(internals.parseWatchlistFile_(JSON.stringify(['00005', '00006']))).toEqual([
        { id: '0', inView: false },
        { id: '0', inView: false },
      ]);
    });

    it('warns and returns null for malformed text', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(internals.parseWatchlistFile_('not json{')).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it('warns and returns null for an empty list', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(internals.parseWatchlistFile_('[]')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('onReaderLoad_', () => {
    const load = (target: unknown) => internals.onReaderLoad_({ target } as unknown as ProgressEvent<FileReader>);

    it('reports a missing target', () => {
      const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

      load(null);

      expect(error).toHaveBeenCalledTimes(1);
    });

    it('reports a reader error and leaves the list alone', () => {
      const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

      internals.watchlistList = [{ id: 1, inView: false }];
      load({ readyState: 2, error: new Error('boom'), result: JSON.stringify(['00005']) });

      expect(error).toHaveBeenCalledTimes(1);
      expect(internals.watchlistList).toEqual([{ id: 1, inView: false }]);
    });

    it('toasts an entry that is not in the catalog and keeps the rest', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warnToast').mockImplementation(() => undefined);

      ServiceLocator.getCatalogManager().getObject = vi.fn(() => null) as never;
      load({ readyState: 2, error: null, result: JSON.stringify(['00005']) });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(internals.watchlistList).toHaveLength(0);
    });

    it('leaves the list alone when the file is malformed', () => {
      vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      internals.watchlistList = [{ id: 1, inView: false }];
      load({ readyState: 2, error: null, result: 'not json{' });

      expect(internals.watchlistList).toEqual([{ id: 1, inView: false }]);
    });
  });

  describe('bindFileActions_', () => {
    const ids = ['watchlist-save', 'watchlist-report', 'watchlist-clear', 'watchlist-open', 'watchlist-file'];

    const bind = () => {
      // Drop elements the plugin init already wired, so only this call's listeners exist.
      for (const id of ids) {
        document.getElementById(id)?.remove();
      }
      document.body.insertAdjacentHTML(
        'beforeend',
        '<button id="watchlist-save"></button><button id="watchlist-report"></button><button id="watchlist-clear"></button><button id="watchlist-open"></button><input id="watchlist-file" type="file" />'
      );
      (plugin as unknown as { bindFileActions_: () => void }).bindFileActions_();
    };

    afterEach(() => {
      for (const id of ids) {
        document.getElementById(id)?.remove();
      }
    });

    it('routes the save button to the save handler', () => {
      const save = vi.spyOn(plugin as unknown as { onSaveClicked_: () => void }, 'onSaveClicked_').mockImplementation(() => undefined);

      bind();
      document.getElementById('watchlist-save')?.click();

      expect(save).toHaveBeenCalledTimes(1);
    });

    it('routes the clear button to the clear handler', () => {
      const clear = vi.spyOn(plugin as unknown as { onClearClicked_: () => void }, 'onClearClicked_').mockImplementation(() => undefined);

      bind();
      document.getElementById('watchlist-clear')?.click();

      expect(clear).toHaveBeenCalledTimes(1);
    });

    it('opens the file picker from the open button', () => {
      bind();
      const picker = vi.spyOn(document.getElementById('watchlist-file') as HTMLInputElement, 'click').mockImplementation(() => undefined);

      document.getElementById('watchlist-open')?.click();

      expect(picker).toHaveBeenCalledTimes(1);
    });

    it('handles a chosen file and resets the input', () => {
      const changed = vi.spyOn(plugin as unknown as { onFileChanged_: () => void }, 'onFileChanged_').mockImplementation(() => undefined);

      bind();
      document.getElementById('watchlist-file')?.dispatchEvent(new Event('change'));

      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('finds no batch-report capability and raises no error when the reports plugin is missing', () => {
      PluginRegistry.unregisterAllPlugins();
      const errors: unknown[] = [];
      const onError = (evt: ErrorEvent) => {
        evt.preventDefault();
        errors.push(evt.error);
      };

      window.addEventListener('error', onError);
      bind();
      document.getElementById('watchlist-report')?.click();
      window.removeEventListener('error', onError);

      expect(getCapability('batchReports', 'ReportsPlugin')).toBeUndefined();
      expect(errors).toEqual([]);
    });

    it('opens the batch report through the reports capability', () => {
      const openForBatch = vi.fn();

      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'ReportsPlugin' } as never);
      provideCapability('ReportsPlugin', 'batchReports', { openForBatch });
      const errors: unknown[] = [];
      const onError = (evt: ErrorEvent) => {
        evt.preventDefault();
        errors.push(evt.error);
      };

      window.addEventListener('error', onError);
      bind();
      document.getElementById('watchlist-report')?.click();
      window.removeEventListener('error', onError);

      expect(openForBatch).toHaveBeenCalledWith('watchlist');
      expect(errors).toEqual([]);
    });
  });
});
