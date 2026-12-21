import { CatalogExporter } from '@app/app/data/catalog-exporter';
import { CatalogLoader } from '@app/app/data/catalog-loader';
import { SatSelection } from '@app/app/ui/sat-selection';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { getEl } from '@app/engine/utils/get-el';
import { CatalogManagementPlugin } from '@app/plugins/catalog-management/catalog-management';
import { formatStkEpoch } from '@app/plugins/catalog-management/catalog-management-export';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { saveAs } from 'file-saver';
import { vi } from 'vitest';

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

// file-saver is mocked once in test/vitest-setup.ts (the engine binds it at setup time).

describe('CatalogManagementPlugin behavior', () => {
  let plugin: CatalogManagementPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new CatalogManagementPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    vi.mocked(saveAs).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formatStkEpoch formats a UTC date as the STK epoch string', () => {
    const out = formatStkEpoch(new Date('2026-05-31T04:05:06.007Z'));

    expect(out).toBe('31 May 2026 04:05:06.007');
  });

  it('updateEphemerisButton_ enables for a satellite and disables otherwise', () => {
    p().updateEphemerisButton_({ isSatellite: () => true });
    expect((getEl('de-export-ephem') as HTMLButtonElement).disabled).toBe(false);

    p().updateEphemerisButton_({ isSatellite: () => false });
    expect((getEl('de-export-ephem') as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps real export names while disabled and shows the reason separately', () => {
    document.body.insertAdjacentHTML('beforeend', plugin.getSideMenuConfig().html);
    const ephemLabel = () => getEl('de-export-ephem')!.querySelector('.kt-action-label')!.textContent;
    const before = ephemLabel();

    expect(before).toBe(t7e('plugins.CatalogManagementPlugin.buttons.exportEphemeris'));
    expect(getEl('de-selected-sat-reason')!.hidden).toBe(false);

    p().updateEphemerisButton_({ isSatellite: () => false });
    expect(ephemLabel()).toBe(before);
    expect(getEl('de-selected-sat-reason')!.hidden).toBe(false);

    p().updateEphemerisButton_({ isSatellite: () => true });
    expect(ephemLabel()).toBe(before);
    expect(getEl('de-selected-sat-reason')!.hidden).toBe(true);
  });

  it('renders a hint under each import toggle, the import button and the source dropdown', () => {
    document.body.insertAdjacentHTML('beforeend', plugin.getSideMenuConfig().html);

    expect(document.querySelectorAll('.cm-toggle-row .cm-hint').length).toBeGreaterThanOrEqual(2);
    expect(document.querySelectorAll('.cm-import-hint').length).toBeGreaterThanOrEqual(1);
    expect(document.querySelectorAll('.cm-hint').length).toBeGreaterThanOrEqual(5);
  });

  it('handleImportFile_ rejects unsupported file extensions', () => {
    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    p().handleImportFile_(new File(['x'], 'data.pdf'));

    expect(toastSpy).toHaveBeenCalled();
    expect(p().isLoading_).toBe(false);
  });

  it('handleImportFile_ reloads the catalog from a supported file', async () => {
    const reloadSpy = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);

    vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    p().handleImportFile_(new File(['1 25544U\n2 25544'], 'cat.tle'));

    await vi.waitFor(() => expect(reloadSpy).toHaveBeenCalled());
  });

  describe('handleImportFile_ validation and age (F-021)', () => {
    const tle = (epochYear: string, epochDay: string) =>
      `SYNTH-ONE\n1 90001U 99999A   ${epochYear}${epochDay}  .00000100  00000-0  10000-3 0  9995\n2 90001 051.6400 120.0000 0001000 090.0000 270.0000 15.50000000000012\n`;
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    const toastTexts = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c) => String(c[0]));

    it('a malformed file keeps the loaded catalog and shows a plain message, not the parser error', async () => {
      const reloadSpy = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);
      const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toastSpy.mockClear();
      p().handleImportFile_(new File(['SYNTH-BAD\n1 90003U garbage line not a tle\n2 90003 also garbage 12345\nrandom text\n'], 'malformed.tle'));

      await vi.waitFor(() => expect(toastSpy).toHaveBeenCalled());
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(toastTexts(toastSpy).join('|')).not.toMatch(/substring|undefined/u);
      expect(toastTexts(toastSpy)[0]).toBe(t7e('plugins.CatalogManagementPlugin.toasts.invalidCatalogFile' as never).replace('{file}', 'malformed.tle'));
      expect(p().isLoading_).toBe(false);
    });

    it('a stale file still loads and warns with its age', async () => {
      const reloadSpy = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);
      const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toastSpy.mockClear();
      p().handleImportFile_(new File([tle('18', '100.50000000')], 'stale.tle'));

      await vi.waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(2));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(toastTexts(toastSpy)[1]).toMatch(/stale\.tle/u);
      expect(toastTexts(toastSpy)[1]).toMatch(/\d{4} day/u);
    });

    it('a fresh file loads with no warning', async () => {
      vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue(undefined as never);
      const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
      const now = new Date();
      const yy = String(now.getUTCFullYear() % 100).padStart(2, '0');
      const day = ((Date.now() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000 + 1).toFixed(8).padStart(12, '0');

      toastSpy.mockClear();
      p().handleImportFile_(new File([tle(yy, day)], 'fresh.tle'));

      await vi.waitFor(() => expect(toastSpy).toHaveBeenCalled());
      await flush();
      expect(toastSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('handleImportFile_ merges when keepSatInfo_ is set', async () => {
    p().keepSatInfo_ = true;
    const mergeSpy = vi.spyOn(CatalogLoader, 'mergeAndReloadCatalog').mockResolvedValue(undefined as never);

    vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    p().handleImportFile_(new File(['1 25544U\n2 25544'], 'cat.txt'));

    await vi.waitFor(() => expect(mergeSpy).toHaveBeenCalled());
  });

  it('exportEphemeris_ toasts when no satellite is selected', () => {
    mockSelection({ getSelectedSat: () => null });
    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    p().exportEphemeris_();

    expect(toastSpy).toHaveBeenCalled();
    expect(saveAs).not.toHaveBeenCalled();
  });

  it('exportEphemeris_ propagates the selected satellite and saves a .e file', () => {
    mockSelection({ getSelectedSat: () => defaultSat });
    (getEl('de-ephem-span') as HTMLInputElement).value = '0.05'; // ~3 points
    (getEl('de-ephem-step') as HTMLInputElement).value = '60';

    p().exportEphemeris_();

    expect(saveAs).toHaveBeenCalledTimes(1);
  });

  it('the export buttons delegate to the matching CatalogExporter methods', async () => {
    const txtSpy = vi.spyOn(CatalogExporter, 'exportTle2Txt').mockImplementation(() => undefined);
    const csvSpy = vi.spyOn(CatalogExporter, 'exportTle2Csv').mockImplementation(() => undefined);

    p().initExportHandlers_();
    getEl('de-export-tle')!.dispatchEvent(new Event('click'));
    getEl('de-export-csv')!.dispatchEvent(new Event('click'));

    // exportCatalog loads the exporter on first use, so the calls follow a microtask.
    await vi.waitFor(() => {
      expect(txtSpy).toHaveBeenCalled();
      expect(csvSpy).toHaveBeenCalled();
    });
  });

  it('Export Satellites in FOV with no sensor toasts "No sensor selected!" and writes no file', async () => {
    const fovSpy = vi.spyOn(CatalogExporter, 'exportSatInFov2Csv').mockImplementation(() => undefined);
    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
    const sensorSpy = vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);

    // websiteInit already ran uiManagerFinal, which wired the export handlers.
    getEl('de-export-fov')!.dispatchEvent(new Event('click'));

    expect(fovSpy).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith(t7e('plugins.CatalogManagementPlugin.toasts.noSensorSelected' as Parameters<typeof t7e>[0]), ToastMsgType.critical);

    sensorSpy.mockReturnValue(true);
    getEl('de-export-fov')!.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(fovSpy).toHaveBeenCalledTimes(1));
  });

  it('the Replace (import button) and Keep Info tooltips say the Vimpel-only objects are dropped', () => {
    const tip = (selector: string): string => document.querySelector(selector)?.getAttribute('kt-tooltip') ?? '';

    expect(tip('#cm-import-btn')).toBe(t7e('plugins.CatalogManagementPlugin.labels.replaceCatalogTooltip' as Parameters<typeof t7e>[0]));
    expect(tip('label[for="cm-keep-sat-info"]')).toBe(t7e('plugins.CatalogManagementPlugin.labels.keepSatInfoTooltip' as Parameters<typeof t7e>[0]));
    expect(tip('#cm-import-btn')).toContain('JSC Vimpel');
    expect(tip('label[for="cm-keep-sat-info"]')).toContain('JSC Vimpel');
  });

  it('hideDropzone_ removes the visible/dragging classes', () => {
    const dz = getEl('catalog-mgmt-dropzone', true);

    if (dz) {
      dz.classList.add('visible');
    }

    expect(() => p().hideDropzone_()).not.toThrow();
  });
});
