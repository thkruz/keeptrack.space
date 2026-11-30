import { SoundNames } from '@app/engine/audio/sounds';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { FilterMenuPlugin } from '@app/plugins/filter-menu/filter-menu';
import { defaultFilterValue, getFilters } from '@app/plugins/filter-menu/filter-menu-core';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('FilterMenuPlugin toggleFilter_ (gates y2)', () => {
  let plugin: FilterMenuPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let play: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    plugin = new FilterMenuPlugin();
    play = vi.fn();
    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
    vi.spyOn(p(), 'setFilterValue_').mockImplementation(() => undefined);
    vi.spyOn(p(), 'saveSettings_').mockImplementation(() => undefined);
    vi.spyOn(p(), 'updateFilterUI_').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('turns an enabled filter off and plays the off sound', () => {
    const filter = getFilters()[0];

    settingsManager.filter[filter.id!] = true;

    p().toggleFilter_(filter.id);

    expect(p().setFilterValue_).toHaveBeenCalledWith(filter.id, false);
    expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_OFF);
    expect(p().saveSettings_).toHaveBeenCalledTimes(1);
    expect(p().updateFilterUI_).toHaveBeenCalledTimes(1);
  });

  it('turns a disabled filter on and plays the on sound', () => {
    const filter = getFilters()[0];

    settingsManager.filter[filter.id!] = false;

    p().toggleFilter_(filter.id);

    expect(p().setFilterValue_).toHaveBeenCalledWith(filter.id, true);
    expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_ON);
  });

  it('starts from the filter default when no value is stored', () => {
    const filter = getFilters()[0];

    delete settingsManager.filter[filter.id!];

    p().toggleFilter_(filter.id);

    expect(p().setFilterValue_).toHaveBeenCalledWith(filter.id, !defaultFilterValue(filter));
  });

  it('treats an unknown filter as on by default', () => {
    delete settingsManager.filter['no-such-filter'];

    p().toggleFilter_('no-such-filter');

    expect(p().setFilterValue_).toHaveBeenCalledWith('no-such-filter', false);
    expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_OFF);
  });

  it('works without a sound manager', () => {
    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue(undefined as never);

    p().toggleFilter_('no-such-filter');

    expect(p().saveSettings_).toHaveBeenCalledTimes(1);
  });
});
