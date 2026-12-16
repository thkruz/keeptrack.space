import { Tooltips } from '@app/app/ui/tooltips';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { createTooltip } from '@app/plugin-api/helpers';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('plugin API helpers reach host services without naming plugin classes', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => vi.restoreAllMocks());

  it('createTooltip goes to the shared tooltip service even when no plugin is looked up', () => {
    const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin');
    const create = vi.spyOn(Tooltips.getInstance(), 'createTooltip');
    const el = document.createElement('span');

    createTooltip(el);

    expect(create).toHaveBeenCalledWith(el);
    expect(getPlugin).not.toHaveBeenCalled();
  });

  it('createTooltip is a no-op without the tooltip service installed', () => {
    const el = document.createElement('span');

    el.setAttribute('kt-tooltip', 'x');

    expect(() => createTooltip(el)).not.toThrow();
  });
});
