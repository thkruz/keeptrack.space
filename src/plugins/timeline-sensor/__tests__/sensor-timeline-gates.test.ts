import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SensorTimeline } from '@app/plugins/timeline-sensor/sensor-timeline';
import type { Seconds } from '@ootk/src/main';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sensorNamed = (objName: string, sensorId: number, name?: string) => ({ ...defaultSensor, objName, sensorId, name: name ?? objName }) as never;

describe('SensorTimeline gates', () => {
  let plugin: SensorTimeline;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    ServiceLocator.getSensorManager().getSensorList = vi.fn((name: string) => (name === 'mw' || name === 'ssn' ? [defaultSensor] : [])) as never;
    plugin = new SensorTimeline();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('addJs sensor restore', () => {
    const s1 = sensorNamed('A', 1);
    const s2 = sensorNamed('B', 2);

    beforeEach(() => {
      p().allSensorLists_ = [s1, s2];
      p().enabledSensors_ = [];
    });

    it('re-enables the sensors saved by the user once the cruncher is ready', () => {
      vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue('[2]');
      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);

      expect(p().enabledSensors_).toEqual([s2]);
    });

    it('falls back to every sensor when none of the saved ids exist any more', () => {
      vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue('[99]');
      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);

      expect(p().enabledSensors_).toEqual([s1, s2]);
    });

    it('keeps the default selection when nothing was saved or the saved list is empty', () => {
      const getItem = vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue(null);

      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);
      expect(p().enabledSensors_).toEqual([]);

      getItem.mockReturnValue('[]');
      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);
      expect(p().enabledSensors_).toEqual([]);
    });
  });

  describe('emitActionUsed_', () => {
    let emit: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      emit = vi.spyOn(EventBus.getInstance(), 'emit');
      PluginRegistry.getPlugin(SelectSatManager)!.selectedSat = 5;
      p().lastActionKey_ = '';
      vi.spyOn(ServiceLocator.getSensorManager(), 'getSensor').mockReturnValue(null as never);
    });

    const actionCalls = () => emit.mock.calls.filter((c) => c[0] === EventBusEvent.pluginActionUsed);

    it('reports the first enabled sensor when the chosen sensor is not in the timeline', () => {
      p().enabledSensors_ = [sensorNamed('A', 1), sensorNamed('B', 2)];
      p().emitActionUsed_();

      expect(actionCalls()).toHaveLength(1);
      expect(actionCalls()[0].slice(1)).toEqual([plugin.id, { satId: 5, sensorId: 'A' }]);
    });

    it('prefers the sensor the user chose when it is enabled', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'getSensor').mockReturnValue({ objName: 'B' } as never);
      p().enabledSensors_ = [sensorNamed('A', 1), sensorNamed('B', 2)];
      p().emitActionUsed_();

      expect(actionCalls()[0][2]).toEqual({ satId: 5, sensorId: 'B' });
    });

    it('emits once per satellite and enabled-sensor set', () => {
      p().enabledSensors_ = [sensorNamed('A', 1)];
      p().emitActionUsed_();
      p().emitActionUsed_();
      expect(actionCalls()).toHaveLength(1);

      p().enabledSensors_ = [sensorNamed('A', 1), sensorNamed('B', 2)];
      p().emitActionUsed_();
      expect(actionCalls()).toHaveLength(2);
    });

    it('emits nothing when no satellite is selected', () => {
      PluginRegistry.getPlugin(SelectSatManager)!.selectedSat = -1;
      p().enabledSensors_ = [sensorNamed('A', 1)];
      p().emitActionUsed_();

      expect(actionCalls()).toHaveLength(0);
    });
  });

  describe('calculateSatInSunPasses', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date(start.getTime() + 60_000);
    const sunlitAt = (pattern: boolean[]) => {
      let i = 0;

      vi.spyOn(SensorTimeline, 'checkSatinSun').mockImplementation(() => pattern[i++] ?? false);
    };

    it('returns one pass per sunlit run, closing a run at the first dark sample', () => {
      sunlitAt([false, true, true, false, true, false]);
      const passes = SensorTimeline.calculateSatInSunPasses(defaultSat, start, end, 10 as Seconds);

      expect(passes.map((x) => [x.start.getTime() - start.getTime(), x.end.getTime() - start.getTime()])).toEqual([
        [10_000, 30_000],
        [40_000, 50_000],
      ]);
    });

    it('returns nothing for a dark orbit or an empty window', () => {
      sunlitAt([]);
      expect(SensorTimeline.calculateSatInSunPasses(defaultSat, start, end, 10 as Seconds)).toEqual([]);
      expect(SensorTimeline.calculateSatInSunPasses(defaultSat, start, start, 10 as Seconds)).toEqual([]);
    });
  });

  describe('handleOnMouseMove_', () => {
    it('redraws the static layer, runs every hover handler and resets the cursor when nothing is hovered', () => {
      const ctx = { reset: vi.fn(), drawImage: vi.fn() };
      const a = vi.fn(() => false);
      const b = vi.fn(() => false);

      p().ctx_ = ctx;
      p().drawEvents_ = { a, missing: undefined, b };
      p().canvas_.style.cursor = 'pointer';
      vi.spyOn(p().canvas_, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20 });

      p().handleOnMouseMove_({ clientX: 110, clientY: 70 });

      expect(ctx.reset).toHaveBeenCalledTimes(1);
      expect(a).toHaveBeenCalledWith(100, 50);
      expect(b).toHaveBeenCalledWith(100, 50);
      expect(p().canvas_.style.cursor).toBe('default');
    });

    it('keeps the pointer cursor while any handler reports a hover, and still runs the rest', () => {
      const first = vi.fn(() => true);
      const second = vi.fn(() => false);

      p().ctx_ = { reset: vi.fn(), drawImage: vi.fn() };
      p().drawEvents_ = { first, second };
      p().canvas_.style.cursor = 'pointer';
      vi.spyOn(p().canvas_, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 });

      p().handleOnMouseMove_({ clientX: 1, clientY: 2 });

      expect(second).toHaveBeenCalledTimes(1);
      expect(p().canvas_.style.cursor).toBe('pointer');
    });
  });
});
