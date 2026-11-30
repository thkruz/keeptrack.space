import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import * as getElModule from '@app/engine/utils/get-el';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SensorTimeline } from '@app/plugins/timeline-sensor/sensor-timeline';
import { SpaceObjectType } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CAN_OBSERVE = 'can Observe';
const IN_FOV = 'In Field of View';
const SAT_IN_SUN = 'Satellite in Sunlight';
const NIGHT = 'Station in Eclipse';
const CLEAR_SKIES = 'Clear Skies';

const sensorOf = (objName: string, sensorId: number, type?: SpaceObjectType) =>
  ({ ...defaultSensor, objName, sensorId, uiName: `${objName}-ui`, name: objName, type: type ?? defaultSensor.type }) as never;

describe('SensorTimeline drawing helpers', () => {
  let plugin: SensorTimeline;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    ServiceLocator.getSensorManager().getSensorList = vi.fn(() => [defaultSensor]) as never;
    plugin = new SensorTimeline();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('setPassFillStyle_', () => {
    const fill = (type: string, length = 0) => {
      p().ctx_ = { fillStyle: 'unset' };
      p().setPassFillStyle_(type, length);

      return p().ctx_.fillStyle;
    };

    it('colours observable passes by length: bad, average, good', () => {
      p().lengthOfBadPass_ = 120;
      p().lengthOfAvgPass_ = 240;
      expect(fill(CAN_OBSERVE, 119)).toBe('rgb(255, 42, 4)');
      expect(fill(CAN_OBSERVE, 120)).toBe('rgb(252, 232, 58)');
      expect(fill(CAN_OBSERVE, 240)).toBe('rgb(86, 240, 0)');
    });

    it('uses one colour per other pass type', () => {
      expect(fill(IN_FOV)).toBe('rgb(14, 140, 140)');
      expect(fill(CLEAR_SKIES)).toBe('rgb(24, 49, 163)');
      expect(fill(SAT_IN_SUN)).toBe('rgb(255, 238, 0)');
      expect(fill(NIGHT)).toBe('rgb(11, 80, 63)');
    });

    it('leaves the fill style alone for an unknown type', () => {
      expect(fill('other')).toBe('unset');
    });
  });

  describe('passTooltipText_', () => {
    const text = (type: string) =>
      (SensorTimeline as never as { passTooltipText_: (s: unknown, a: string, b: string) => string }).passTooltipText_(
        { type, sensor: { uiName: 'Eglin' } },
        '01:02:03',
        '04:05:06'
      );

    it('starts with sensor and time range for every type', () => {
      for (const type of [CAN_OBSERVE, IN_FOV, NIGHT, CLEAR_SKIES, SAT_IN_SUN]) {
        expect(text(type).startsWith('Eglin: 01:02:03 - 04:05:06')).toBe(true);
      }
    });

    it('adds a distinct label per known type and none for the sunlight row', () => {
      const labels = new Set([CAN_OBSERVE, IN_FOV, NIGHT, CLEAR_SKIES].map(text));

      expect(labels.size).toBe(4);
      expect(text(SAT_IN_SUN)).toBe('Eglin: 01:02:03 - 04:05:06');
      expect(text(CAN_OBSERVE)).toMatch(/\(.+\)$/u);
    });
  });

  describe('drawNoPassesBar_', () => {
    it('paints a gray bar and registers a hover handler that only fires over the bar', () => {
      const fillRect = vi.fn();

      p().ctx_ = { fillRect, fillStyle: '' };
      p().leftOffset = 100;
      p().width = 500;
      p().drawEvents_ = {};
      const tooltip = vi.spyOn(p(), 'drawTooltip_').mockImplementation(() => undefined);
      const sensorPass = { sensor: { uiName: 'Eglin', id: 7 }, passes: [], type: CAN_OBSERVE };

      p().drawNoPassesBar_(sensorPass, 2, 50, 20);

      expect(p().ctx_.fillStyle).toBe('rgba(200, 200, 200, 0.2)');
      expect(fillRect).toHaveBeenCalledWith(100, 40, 500, 20);
      const handler = p().drawEvents_['2 - 7 - no - passes'];

      expect(handler(300, 55)).toBe(true);
      expect(tooltip).toHaveBeenCalledTimes(1);
      expect(handler(99, 55)).toBe(false);
      expect(handler(601, 55)).toBe(false);
      expect(handler(300, 39)).toBe(false);
      expect(handler(300, 61)).toBe(false);
      expect(tooltip).toHaveBeenCalledTimes(1);
    });
  });

  describe('weatherAt_', () => {
    const report = { hourly: [new Date(0)], cloudCover: [10] };

    it('is unknown while the satellite is out of view', () => {
      p().useWeather = true;
      expect(p().weatherAt_(false, true, report, new Date(0))).toBe(2);
    });

    it('is clear for non-optical sensors and when weather is off', () => {
      p().useWeather = false;
      expect(p().weatherAt_(true, true, report, new Date(0))).toBe(1);
      p().useWeather = true;
      expect(p().weatherAt_(true, false, report, new Date(0))).toBe(1);
    });

    it('is unknown for an optical sensor whose weather report is missing', () => {
      p().useWeather = true;
      expect(p().weatherAt_(true, true, null, new Date(0))).toBe(2);
    });

    it('follows the forecast for an optical sensor', () => {
      p().useWeather = true;
      expect(p().weatherAt_(true, true, report, new Date(0))).toBe(1);
      expect(p().weatherAt_(true, true, { hourly: [new Date(0)], cloudCover: [90] }, new Date(0))).toBe(0);
    });
  });

  describe('plot layout', () => {
    const optical = sensorOf('Opt', 1, SpaceObjectType.OPTICAL);
    const radar = sensorOf('Rad', 2, SpaceObjectType.PHASED_ARRAY_RADAR);
    const row = (sensor: unknown) => ({ sensor, passes: [], type: CAN_OBSERVE }) as never;

    it('isOpticalRow_ is false for a missing row and for a non-optical sensor', () => {
      const isOpticalRow = (list: unknown[], i: number) => (SensorTimeline as never as { isOpticalRow_: (l: unknown[], i: number) => boolean }).isOpticalRow_(list, i);

      expect(isOpticalRow([row(optical)], 0)).toBe(true);
      expect(isOpticalRow([row(radar)], 0)).toBe(false);
      expect(isOpticalRow([], 0)).toBe(false);
    });

    it('calcPlotHeight_ adds the optical rows only in the detailed plot, weather only when used', () => {
      p().topOffset = 10;
      const rows = [row(optical)];
      const height = () => p().calcPlotHeight_(rows, rows, rows, rows, 10, 5, 5);
      const unit = 5 + 10 + 5;

      p().detailedPlot = false;
      p().useWeather = true;
      const simple = height();

      p().detailedPlot = true;
      p().useWeather = false;
      const detailed = height();

      p().useWeather = true;
      const withWeather = height();

      expect(detailed - simple).toBe(2 * unit + 5 + 15);
      expect(withWeather - detailed).toBe(unit);
    });

    it('drawDetailedSensorRows_ draws one row per optical list and returns the advanced y', () => {
      const draw = vi.spyOn(p(), 'drawPasses_').mockImplementation(() => undefined);
      const rows = [row(optical)];
      const radarRows = [row(radar)];

      p().useWeather = true;
      expect(p().drawDetailedSensorRows_(0, rows, rows, rows, 0, 0, 100, 10, 5, 5)).toBe(100 + 3 * 20);
      expect(draw).toHaveBeenCalledTimes(3);

      draw.mockClear();
      p().useWeather = false;
      expect(p().drawDetailedSensorRows_(0, rows, radarRows, rows, 0, 0, 100, 10, 5, 5)).toBe(100 + 20);
      expect(draw).toHaveBeenCalledTimes(1);
    });

    it('drawTimeline_ draws every sensor row and the sunlight row, then snapshots the canvas', () => {
      const draw = vi.spyOn(p(), 'drawPasses_').mockImplementation(() => undefined);
      const empty = vi.spyOn(p(), 'drawEmptyPlot_').mockImplementation(() => undefined);
      const drawImage = vi.fn();

      p().canvas_ = { height: 400, addEventListener: vi.fn() };
      p().canvasStatic_ = { getContext: () => ({ drawImage }) };
      p().height = null;
      p().detailedPlot = true;
      p().useWeather = true;
      const rows = [row(optical)];

      p().drawTimeline_(rows, rows, [row(optical)], rows, rows);

      // can observe + in fov + night + clear for the one sensor, plus the sunlight row
      expect(draw).toHaveBeenCalledTimes(5);
      expect(empty).toHaveBeenCalledTimes(1);
      expect(p().canvas_.addEventListener).toHaveBeenCalledWith('mousemove', expect.any(Function));
      expect(drawImage).toHaveBeenCalledWith(p().canvas_, 0, 0);
      expect(p().height).toBe(300);

      draw.mockClear();
      p().detailedPlot = false;
      p().drawTimeline_(rows, rows, [], rows, rows);
      expect(draw).toHaveBeenCalledTimes(1);
    });
  });

  describe('calculateSensors_', () => {
    const buildList = () => {
      const list = document.getElementById('sensor-timeline-sensor-list') as HTMLElement;

      list.innerHTML = '';

      return list;
    };

    it('warns when the list element is missing', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.spyOn(getElModule, 'getEl').mockReturnValue(null);
      p().calculateSensors_();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('builds one toggle per named sensor and toggles it on click', () => {
      const list = buildList();
      const a = sensorOf('A', 1);
      const b = { ...(sensorOf('B', 2) as object), objName: '' } as never;

      p().allSensorLists_ = [a, b];
      p().enabledSensors_ = [a];
      p().ctxStatic_ = { reset: vi.fn() };
      const update = vi.spyOn(p(), 'updateTimeline').mockImplementation(() => Promise.resolve());
      const save = vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);

      p().calculateSensors_();

      const buttons = list.querySelectorAll('button');

      expect(buttons).toHaveLength(1);
      expect(buttons[0].classList.contains('is-on')).toBe(true);

      buttons[0].click();
      expect(buttons[0].classList.contains('is-off')).toBe(true);
      expect(p().enabledSensors_).toEqual([]);

      buttons[0].click();
      expect(buttons[0].classList.contains('is-on')).toBe(true);
      expect(p().enabledSensors_).toEqual([a]);
      expect(update).toHaveBeenCalledTimes(2);
      expect(save).toHaveBeenLastCalledWith(expect.anything(), '[1]');
    });
  });
});
