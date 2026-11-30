import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { keepTrackApi } from '@app/keepTrackApi';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';
import { KTOC_MENU_IDS, KtocNoticesPlugin } from '../ktoc-notices';
import { flush, NOTICE_IN_CATALOG, NOTICE_RELOCATION, okResult } from './ktoc-notices-fixtures';

const rowFor = (id: string) => document.querySelector<HTMLTableRowElement>(`#${KTOC_MENU_IDS.TABLE} tr.ktoc-notice-row[data-notice-id="${id}"]`)!;

describe('KtocNoticesPlugin row selection', () => {
  let plugin: KtocNoticesPlugin;

  beforeEach(async () => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new KtocNoticesPlugin(vi.fn(() => Promise.resolve(okResult([NOTICE_RELOCATION, NOTICE_IN_CATALOG]))));
    websiteInit(plugin);
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, KTOC_MENU_IDS.BOTTOM_ICON);
    await flush();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('jumps the clock, selects the satellite and highlights only the clicked row when the object is in the catalog', () => {
    const jump = vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);
    const select = vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);
    const stale = rowFor(NOTICE_RELOCATION.notice_id);

    stale.classList.add('ktoc-notice-row-selected');
    rowFor(NOTICE_IN_CATALOG.notice_id).querySelector('td')!.click();

    expect(jump).toHaveBeenCalledWith(NOTICE_IN_CATALOG.event_date_ms);
    expect(select).toHaveBeenCalledTimes(1);
    expect(plugin['selectedNoticeId_']).toBe(NOTICE_IN_CATALOG.notice_id);
    expect(rowFor(NOTICE_IN_CATALOG.notice_id).classList.contains('ktoc-notice-row-selected')).toBe(true);
    expect(stale.classList.contains('ktoc-notice-row-selected')).toBe(false);
  });

  it('toasts a caution and leaves the clock and selection alone when the NORAD id is not in the catalog', () => {
    const jump = vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);
    const select = vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);
    const toastSpy = vi.spyOn(keepTrackApi, 'toast').mockImplementation(() => undefined);

    rowFor(NOTICE_RELOCATION.notice_id).querySelector('td')!.click();

    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy.mock.calls[0][0]).toContain(String(NOTICE_RELOCATION.norad_id));
    expect(jump).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(rowFor(NOTICE_RELOCATION.notice_id).classList.contains('ktoc-notice-row-selected')).toBe(false);
  });

  it('still records the selection when the table element is missing', () => {
    vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);
    vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);
    const table = document.getElementById(KTOC_MENU_IDS.TABLE)!;

    table.id = 'ktoc-table-renamed';
    plugin['selectNotice_'](NOTICE_IN_CATALOG);

    expect(plugin['selectedNoticeId_']).toBe(NOTICE_IN_CATALOG.notice_id);
    expect(document.querySelector('.ktoc-notice-row-selected')).toBeNull();
  });
});
