import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { LookAnglesPlugin } from '@app/plugins/sensor/look-angles-plugin';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/**
 * Registers beforeEach/afterEach hooks that build an initialized LookAnglesPlugin with its menu
 * active, and returns accessors for the plugin (untyped, to reach private members) and the
 * text of a rendered results-table row.
 */
export const useLookAnglesPlugin = () => {
  let plugin: LookAnglesPlugin;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new LookAnglesPlugin();
    websiteInit(plugin);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (plugin as any).isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    p: () => plugin as any,
    cells: (rowIdx: number) => Array.from(getEl('looks')!.querySelectorAll('tr')[rowIdx].querySelectorAll('td')).map((c) => c.textContent),
  };
};
