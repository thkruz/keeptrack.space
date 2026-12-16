import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { ScenarioManagementPlugin } from '@app/plugins/scenario-management/scenario-management';
import { ScenarioManagementMenu } from '@app/plugins/scenario-management/scenario-management-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

vi.mock('file-saver', () => ({ __esModule: true, default: vi.fn(), saveAs: vi.fn() }));

describe('ScenarioManagementMenu.addHtml with no form rendered', () => {
  beforeEach(() => {
    setupStandardEnvironment([ScenarioManagementPlugin]);
    // getEl throws for a missing id under node; the browser returns null.
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the core plugin reference and wires nothing when the inputs are absent', () => {
    const menu = new ScenarioManagementMenu();
    const core = new ScenarioManagementPlugin();
    const base = Object.getPrototypeOf(ScenarioManagementMenu.prototype);
    const onSubmit = vi.spyOn(menu as unknown as { onSubmit_: () => void }, 'onSubmit_');

    vi.spyOn(base, 'addHtml').mockImplementation(() => undefined);
    vi.spyOn(PluginRegistry, 'getPluginById').mockReturnValue(core);

    menu.addHtml();
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

    expect((menu as unknown as { corePlugin_: unknown }).corePlugin_).toBe(core);
    expect(document.getElementById('scenario-management-form-name')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
