import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { BestPassPlugin } from '@app/plugins/best-pass/best-pass';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('BestPassPlugin gates y2', () => {
  let plugin: BestPassPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const C = BestPassPlugin as any;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new BestPassPlugin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('emitActionUsed_', () => {
    const setup = (ids: Record<string, number | null>) => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ sccNum2Id: vi.fn((n: string) => ids[n] ?? null) } as never);

      return vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
    };

    it('emits one signal per distinct satellite with the sensor objName', () => {
      const emit = setup({ '25544': 1, '43013': 2 });

      p().emitActionUsed_('25544 43013,25544', { objName: 'EGLIN', name: 'Eglin Radar' });

      expect(emit.mock.calls).toEqual([
        [EventBusEvent.pluginActionUsed, 'BestPassPlugin', { satId: 1, sensorId: 'EGLIN' }],
        [EventBusEvent.pluginActionUsed, 'BestPassPlugin', { satId: 2, sensorId: 'EGLIN' }],
      ]);
    });

    it('falls back to the sensor name', () => {
      const emit = setup({ '1': 7 });

      p().emitActionUsed_('1', { name: 'Eglin Radar' });

      expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, 'BestPassPlugin', { satId: 7, sensorId: 'Eglin Radar' });
    });

    it('omits the sensor when there is none and skips unknown or empty tokens', () => {
      const emit = setup({ '1': 7 });

      p().emitActionUsed_('1,,99999', null);

      expect(emit.mock.calls).toEqual([[EventBusEvent.pluginActionUsed, 'BestPassPlugin', { satId: 7 }]]);
    });
  });

  describe('sensorDisplayName_', () => {
    it('prefers uiName, then shortName, then name', () => {
      expect(C.sensorDisplayName_({ uiName: 'UI', shortName: 'SH', name: 'NM' })).toBe('UI');
      expect(C.sensorDisplayName_({ shortName: 'SH', name: 'NM' })).toBe('SH');
      expect(C.sensorDisplayName_({ name: 'NM' })).toBe('NM');
    });

    it('returns null when the sensor has no name at all', () => {
      expect(C.sensorDisplayName_({})).toBeNull();
    });
  });
});
