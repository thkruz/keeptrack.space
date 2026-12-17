import { CatalogExporter } from '@app/app/data/catalog-exporter';
import { CatalogLoader } from '@app/app/data/catalog-loader';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { CatalogManagementPlugin } from '@app/plugins/catalog-management/catalog-management';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/** Smallest content that passes CatalogLoader.parseTceContent (imports are validated before any reload). */
const VALID_TLE = '1 25544U\n2 25544';

describe('CatalogManagementPlugin import and export helpers', () => {
  let plugin: CatalogManagementPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new CatalogManagementPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    p().isLoading_ = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // websiteInit has already run uiManagerFinal_, so the import handlers are wired to the rendered menu
  describe('initImportHandlers_ (wired at init)', () => {
    it('mirrors the two toggles into plugin state', () => {
      const keep = getEl('cm-keep-sat-info') as HTMLInputElement;
      const newOnly = getEl('cm-import-new-only') as HTMLInputElement;

      keep.checked = true;
      keep.dispatchEvent(new Event('change'));
      newOnly.checked = true;
      newOnly.dispatchEvent(new Event('change'));
      expect(p().keepSatInfo_).toBe(true);
      expect(p().importNewOnly_).toBe(true);
      keep.checked = false;
      keep.dispatchEvent(new Event('change'));
      expect(p().keepSatInfo_).toBe(false);
    });

    it('opens the file picker from the import button', () => {
      const fileInput = getEl('cm-import-file') as HTMLInputElement;
      const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => undefined);

      getEl('cm-import-btn')!.dispatchEvent(new Event('click'));
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('imports the chosen file and ignores an empty selection', () => {
      const fileInput = getEl('cm-import-file') as HTMLInputElement;
      const importSpy = vi.spyOn(p(), 'handleImportFile_').mockImplementation(() => undefined);
      const file = new File(['x'], 'a.tle');

      Object.defineProperty(fileInput, 'files', { configurable: true, value: [] });
      fileInput.dispatchEvent(new Event('change'));
      expect(importSpy).not.toHaveBeenCalled();
      Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
      fileInput.dispatchEvent(new Event('change'));
      expect(importSpy).toHaveBeenCalledWith(file);
    });
  });

  describe('exportTle_', () => {
    const setSelects = (source: string, format: string) => {
      (getEl('de-tle-source') as HTMLSelectElement).innerHTML = `<option value="${source}" selected>${source}</option>`;
      (getEl('de-tle-format') as HTMLSelectElement).innerHTML = `<option value="${format}" selected>${format}</option>`;
    };

    it('exports 3-line TLEs of the whole catalog without analysts for the official source', async () => {
      const spy = vi.spyOn(CatalogExporter, 'exportTle2Txt').mockImplementation(() => undefined);

      setSelects('official', '3');
      p().exportTle_();
      await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(ServiceLocator.getCatalogManager().objectCache, 3, true));
    });

    it('exports 2-line TLEs of the whole catalog with analysts for the keeptrack source', async () => {
      const spy = vi.spyOn(CatalogExporter, 'exportTle2Txt').mockImplementation(() => undefined);

      setSelects('keeptrack', '2');
      p().exportTle_();
      await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(ServiceLocator.getCatalogManager().objectCache, 2, false));
    });
  });

  describe('handleImportFile_', () => {
    let toast: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
      toast.mockClear();
    });

    it('does nothing while another import is loading', () => {
      p().isLoading_ = true;
      const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);

      p().handleImportFile_(new File([VALID_TLE], 'a.tle'));
      expect(reload).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });

    it('in new-only mode toasts when nothing new was found', async () => {
      p().importNewOnly_ = true;
      vi.spyOn(p(), 'importNewSatsOnly_').mockResolvedValue(0);
      p().handleImportFile_(new File([VALID_TLE], 'a.tle'));
      await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(p().isLoading_).toBe(false));
    });

    it('in new-only mode reports the added count and file name', async () => {
      p().importNewOnly_ = true;
      vi.spyOn(p(), 'importNewSatsOnly_').mockResolvedValue(4);
      p().handleImportFile_(new File([VALID_TLE], 'fresh.txt'));
      await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
      expect(String(toast.mock.calls[0][0])).toContain('4');
      expect(String(toast.mock.calls[0][0])).toContain('fresh.txt');
    });

    it('toasts a failure and clears the loading flag when the reload throws', async () => {
      const err = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

      vi.spyOn(CatalogLoader, 'reloadCatalog').mockRejectedValue(new Error('bad'));
      p().handleImportFile_(new File([VALID_TLE], 'broken.tle'));
      await vi.waitFor(() => expect(err).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(p().isLoading_).toBe(false));
      expect(String(toast.mock.calls.at(-1)?.[0])).toContain('broken.tle');
    });

    it('clears the loading flag when the reader yields no text', async () => {
      const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);

      vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
        this.onload?.({ target: { result: null } } as never);
      });
      p().handleImportFile_(new File([VALID_TLE], 'a.tle'));
      await vi.waitFor(() => expect(p().isLoading_).toBe(false));
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('setActionLabel_', () => {
    const fn = (CatalogManagementPlugin as never as { setActionLabel_: (a: string, b: string) => void }).setActionLabel_;

    it('replaces only the label span text', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="lbl-btn"><span class="kt-action-label">Old</span><i>icon</i></button>');
      fn('lbl-btn', 'New');
      expect(document.querySelector('#lbl-btn .kt-action-label')?.textContent).toBe('New');
      expect(document.querySelector('#lbl-btn i')?.textContent).toBe('icon');
    });

    it('ignores a button without a label span', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="lbl-bare">Keep</button>');
      fn('lbl-bare', 'X');
      expect(getEl('lbl-bare')?.textContent).toBe('Keep');
    });
  });
});
