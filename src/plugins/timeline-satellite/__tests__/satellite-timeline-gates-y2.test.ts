import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SatelliteTimeline } from '@app/plugins/timeline-satellite/satellite-timeline';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('SatelliteTimeline gates y2 addJs selectSatData', () => {
  let plugin: SatelliteTimeline;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let disable: ReturnType<typeof vi.fn>;
  let enable: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let reset: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, WatchlistPlugin]);
    plugin = new SatelliteTimeline();
    websiteInit(plugin);
    document.body.insertAdjacentHTML('beforeend', '<div id="sat-watchlist-toggle"></div>');
    disable = vi.fn();
    enable = vi.fn();
    update = vi.fn();
    reset = vi.fn();
    p().setBottomIconToDisabled = disable;
    p().setBottomIconToEnabled = enable;
    p().updateTimeline = update;
    p().ctxStatic_ = { reset };
    p().canvas_ = document.createElement('canvas');
  });

  afterEach(() => {
    document.getElementById('sat-watchlist-toggle')?.remove();
    vi.restoreAllMocks();
  });

  const select = (sat: unknown) => EventBus.getInstance().emit(EventBusEvent.selectSatData, sat as never, 0);

  it('disables the icon when nothing is selected and the watchlist is empty', () => {
    vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ watchlistList: [] } as never);

    select(null);

    expect(disable).toHaveBeenCalledTimes(1);
    expect(enable).not.toHaveBeenCalled();
  });

  it('enables the icon when a sensor is selected', () => {
    vi.spyOn(p(), 'verifySensorSelected').mockReturnValue(true);

    select({ id: 1 });

    expect(enable).toHaveBeenCalledTimes(1);
    expect(disable).not.toHaveBeenCalled();
  });

  it('changes neither state when no sensor is selected', () => {
    vi.spyOn(p(), 'verifySensorSelected').mockReturnValue(false);

    select({ id: 1 });

    expect(enable).not.toHaveBeenCalled();
    expect(disable).not.toHaveBeenCalled();
  });

  it('redraws and shows the canvas for a selection while the menu is open', () => {
    vi.spyOn(p(), 'verifySensorSelected').mockReturnValue(false);
    p().isMenuButtonActive = true;
    p().canvas_.style.display = 'none';

    select({ id: 1 });

    expect(reset).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(p().canvas_.style.display).toBe('block');
  });

  it('does not redraw while the menu is open and the selection is cleared', () => {
    vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ watchlistList: [1] } as never);
    vi.spyOn(p(), 'verifySensorSelected').mockReturnValue(false);
    p().isMenuButtonActive = true;

    select(null);

    expect(update).not.toHaveBeenCalled();
  });
});
