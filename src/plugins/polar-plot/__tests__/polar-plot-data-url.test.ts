/* eslint-disable dot-notation */

import { ServiceLocator } from '@app/engine/core/service-locator';
import { PolarPlotPlugin } from '@app/plugins/polar-plot/polar-plot';
import * as polarPass from '@app/plugins/polar-plot/polar-plot-pass';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('PolarPlotPlugin renderToDataUrl', () => {
  let plugin: PolarPlotPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const fakeSat = { sccNum: '25544', isSatellite: () => true };
  const catalog = { getObject: vi.fn(), sccNum2Id: vi.fn(), calcSatrec: vi.fn() };
  const selected = { getSelectedSat: vi.fn() };
  const pass = { id: 'pass-0' };
  const canvas = { toDataURL: vi.fn() };
  let findPasses: ReturnType<typeof vi.spyOn>;
  let renderCanvas: ReturnType<typeof vi.spyOn>;
  let sensor: { isSensor: () => boolean } | null;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new PolarPlotPlugin();
    websiteInit(plugin);
    sensor = { isSensor: () => true };
    catalog.getObject.mockReset().mockReturnValue(fakeSat);
    catalog.sccNum2Id.mockReset().mockReturnValue(7);
    catalog.calcSatrec.mockReset().mockReturnValue({ satrec: true });
    selected.getSelectedSat.mockReset().mockReturnValue(fakeSat);
    canvas.toDataURL.mockReset().mockReturnValue('data:image/png;base64,AAA');
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ getSensor: () => sensor } as never);
    mockSelection(selected);
    findPasses = vi.spyOn(polarPass, 'findPolarPasses').mockReturnValue([pass, { id: 'pass-1' }] as never);
    vi.spyOn(plugin as never, 'buildPassDeps_' as never).mockReturnValue({} as never);
    vi.spyOn(plugin as never, 'buildLabels_' as never).mockReturnValue({} as never);
    renderCanvas = vi.spyOn(plugin as never, 'renderPassToCanvas_' as never).mockReturnValue(canvas as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it('returns null when there is no sensor or it is not a sensor', () => {
    sensor = null;
    expect(plugin.renderToDataUrl()).toBeNull();
    sensor = { isSensor: () => false };
    expect(plugin.renderToDataUrl()).toBeNull();
    expect(findPasses).not.toHaveBeenCalled();
  });

  it('renders the selected satellite by default and returns the canvas data URL', () => {
    expect(plugin.renderToDataUrl()).toBe('data:image/png;base64,AAA');
    expect(selected.getSelectedSat).toHaveBeenCalledTimes(1);
    expect(findPasses.mock.calls[0][0]).toBe('25544');
  });

  it('looks the satellite up by satId before anything else', () => {
    plugin.renderToDataUrl({ satId: 0, sccNum: '1' });
    expect(catalog.getObject).toHaveBeenCalledWith(0);
    expect(catalog.sccNum2Id).not.toHaveBeenCalled();
    expect(selected.getSelectedSat).not.toHaveBeenCalled();
  });

  it('resolves a sccNum through the catalog and returns null for an unknown one', () => {
    plugin.renderToDataUrl({ sccNum: '25544' });
    expect(catalog.sccNum2Id).toHaveBeenCalledWith('25544');
    expect(catalog.getObject).toHaveBeenCalledWith(7);

    catalog.sccNum2Id.mockReturnValue(null);
    expect(plugin.renderToDataUrl({ sccNum: '99999' })).toBeNull();
  });

  it('returns null when the object is not a satellite', () => {
    catalog.getObject.mockReturnValue({ isSatellite: () => false });
    expect(plugin.renderToDataUrl({ satId: 3 })).toBeNull();
    expect(catalog.calcSatrec).not.toHaveBeenCalled();
  });

  it('returns null when the satrec cannot be computed', () => {
    catalog.calcSatrec.mockImplementation(() => {
      throw new Error('bad tle');
    });
    expect(plugin.renderToDataUrl()).toBeNull();
    expect(findPasses).not.toHaveBeenCalled();
  });

  it('returns null when the requested pass index does not exist', () => {
    expect(plugin.renderToDataUrl({ passIndex: 5 })).toBeNull();
    expect(renderCanvas).not.toHaveBeenCalled();
  });

  it('returns null when the canvas cannot be rendered', () => {
    renderCanvas.mockReturnValue(null as never);
    expect(plugin.renderToDataUrl()).toBeNull();
  });

  it('forwards windowDays, passIndex and size to the pass search and renderer', () => {
    plugin.renderToDataUrl({ windowDays: 3, passIndex: 1, size: 640 });
    expect(findPasses.mock.calls[0][4]).toMatchObject({ windowDays: 3 });
    expect(renderCanvas).toHaveBeenCalledWith({ id: 'pass-1' }, expect.anything(), 640, 640);
  });

  it('uses the plugin default window when windowDays is not given', () => {
    p().windowDays_ = 9;
    plugin.renderToDataUrl();
    expect(findPasses.mock.calls[0][4]).toMatchObject({ windowDays: 9 });
  });
});
