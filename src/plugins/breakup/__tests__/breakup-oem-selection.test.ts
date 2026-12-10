import { SatSelection } from '@app/app/ui/sat-selection';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { Breakup } from '@app/plugins/breakup/breakup';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('Breakup with an OEM (non-TLE) selection', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  it('rejects a non-Satellite selection and explains why', () => {
    const plugin = new Breakup();

    websiteInit(plugin);
    const oem = { isSatellite: () => true, id: 1 } as never;

    expect(plugin['isSelectionSupported_'](oem)).toBe(false);
    mockSelection({ getSelectedSat: () => oem });
    expect(plugin.getDisabledReason()).toBe(t7e('pluginDrawer.reasonSelectTleSatellite'));
  });

  it('keeps the icon disabled when an OEM object is selected', () => {
    const plugin = new Breakup();

    websiteInit(plugin);
    const enableSpy = vi.spyOn(plugin, 'setBottomIconToEnabled');
    const disableSpy = vi.spyOn(plugin, 'setBottomIconToDisabled');

    EventBus.getInstance().emit(EventBusEvent.selectSatData, { isSatellite: () => true, id: 1 } as never, 1);

    expect(disableSpy).toHaveBeenCalled();
    expect(enableSpy).not.toHaveBeenCalled();
  });
});
