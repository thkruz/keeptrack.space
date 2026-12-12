import { ServiceLocator } from '@app/engine/core/service-locator';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Internals = {
  syncDateInput_: (date: Date) => void;
  refreshClockText_: (zone: string, tm: ReturnType<typeof ServiceLocator.getTimeManager>) => void;
  ensureDateDom_: () => boolean;
  writeClockText_: () => void;
  onDateInputChange_: () => void;
  wireZoneChip_: () => void;
  uiManagerFinal_: () => void;
  lastDateStr_: string | null;
  lastJdayStr_: string | null;
  lastTimeTextStr_: string | null;
  simulationTimeSerialized_: string | null;
  displayZone_: string;
  zoneChipOpen_: boolean;
  dateDOM: HTMLElement | null;
  isCreateClockDOMOnce_: boolean;
  timeTextStr: string;
  isEditTimeOpen: boolean;
};

describe('DateTimeManager clock DOM helpers', () => {
  let dtm: DateTimeManager;
  let internals: Internals;
  let isThisNodeMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.body.innerHTML = '';
    isThisNodeMock = vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(true);
    setupStandardEnvironment([TopMenu]);
    dtm = new DateTimeManager();
    internals = dtm as unknown as Internals;
  });

  describe('updateDateTime', () => {
    it('writes the day of year and the clock text once the elements exist, and skips unchanged writes', () => {
      document.body.innerHTML = '<div id="jday"></div><div id="datetime-text"></div>';
      settingsManager.isUseJdayOnTopMenu = true;
      const time = ServiceLocator.getTimeManager();

      time.simulationTimeObj = new Date(Date.UTC(2021, 1, 1, 4, 5, 6));
      dtm.updateDateTime(time.simulationTimeObj);

      expect(internals.lastJdayStr_).toBe('JDAY 32');
      expect((document.getElementById('datetime-text') as HTMLElement).innerText).toBe('04:05:06');

      settingsManager.isUseJdayOnTopMenu = false;
      dtm.updateDateTime(time.simulationTimeObj);
      expect(internals.lastJdayStr_).toBe('');
    });

    it('stops before the clock when the jday element is missing', () => {
      document.body.innerHTML = '<div id="datetime-text"></div>';
      dtm.updateDateTime(new Date(Date.UTC(2021, 1, 1)));

      expect(internals.timeTextStr).toBe('');
    });

    it('stops before the status line when the clock element is missing', () => {
      document.body.innerHTML = '<div id="jday"></div><div id="datetime-status"></div>';
      dtm.updateDateTime(new Date(Date.UTC(2021, 1, 1)));

      expect(internals.dateDOM).toBeNull();
      expect((document.getElementById('datetime-status') as HTMLElement).textContent).toBe('');

      // Positive control: once the clock element exists the same call fills the status line.
      document.body.insertAdjacentHTML('beforeend', '<div id="datetime-text"></div>');
      dtm.updateDateTime(new Date(Date.UTC(2021, 1, 1)));
      expect((document.getElementById('datetime-status') as HTMLElement).textContent).not.toBe('');
    });
  });

  describe('syncDateInput_', () => {
    it('does nothing under node', () => {
      document.body.innerHTML = '<input id="datetime-input-tb">';
      internals.syncDateInput_(new Date(Date.UTC(2021, 4, 6)));

      expect((document.getElementById('datetime-input-tb') as HTMLInputElement).value).toBe('');
      expect(internals.lastDateStr_).toBeNull();
    });

    it('writes the date once and skips an unchanged day', () => {
      isThisNodeMock.mockReturnValue(false);
      document.body.innerHTML = '<input id="datetime-input-tb">';
      const input = document.getElementById('datetime-input-tb') as HTMLInputElement;

      internals.syncDateInput_(new Date(Date.UTC(2021, 4, 6, 3)));
      expect(input.value).toBe('2021-05-06');
      expect(internals.lastDateStr_).toBe('2021-05-06');

      input.value = 'edited';
      internals.syncDateInput_(new Date(Date.UTC(2021, 4, 6, 9)));
      expect(input.value).toBe('edited');

      internals.syncDateInput_(new Date(Date.UTC(2021, 4, 7)));
      expect(input.value).toBe('2021-05-07');
    });

    it('keeps the last string when the input is missing', () => {
      isThisNodeMock.mockReturnValue(false);
      internals.syncDateInput_(new Date(Date.UTC(2021, 4, 6)));

      expect(internals.lastDateStr_).toBeNull();
    });
  });

  describe('refreshClockText_', () => {
    const tmWith = (date: Date) => ({ simulationTimeObj: date }) as unknown as ReturnType<typeof ServiceLocator.getTimeManager>;

    it('builds HH:MM:SS for UTC and stores the serialized time', () => {
      internals.refreshClockText_('UTC', tmWith(new Date(Date.UTC(2021, 4, 6, 7, 8, 9))));

      expect(internals.timeTextStr).toBe('07:08:09');
      expect(internals.simulationTimeSerialized_).toBe('2021-05-06T07:08:09.000Z');
    });

    it('uses the zone clock for a non-UTC zone', () => {
      internals.refreshClockText_('America/New_York', tmWith(new Date(Date.UTC(2021, 0, 6, 12, 0, 0))));

      expect(internals.timeTextStr).toBe('07:00:00');
    });

    it('keeps the text while the time moved less than a second', () => {
      const date = new Date(Date.UTC(2021, 4, 6, 7, 8, 9));

      internals.refreshClockText_('UTC', tmWith(date));
      internals.timeTextStr = 'kept';
      internals.refreshClockText_('UTC', tmWith(new Date(date.getTime() + 10)));

      expect(internals.timeTextStr).toBe('kept');
    });
  });

  describe('ensureDateDom_', () => {
    it('returns true without looking when the element is cached', () => {
      internals.dateDOM = document.createElement('div');

      expect(internals.ensureDateDom_()).toBe(true);
    });

    it('finds and caches the clock element', () => {
      document.body.innerHTML = '<div id="datetime-text"></div>';

      expect(internals.ensureDateDom_()).toBe(true);
      expect(internals.dateDOM).toBe(document.getElementById('datetime-text'));
    });

    it('returns false while the element does not exist', () => {
      expect(internals.ensureDateDom_()).toBe(false);
      expect(internals.dateDOM).toBeNull();
    });
  });

  describe('writeClockText_', () => {
    it('creates the text once then updates the node in place', () => {
      const el = document.createElement('div');

      internals.dateDOM = el;
      internals.timeTextStr = '01:02:03';
      internals.writeClockText_();
      expect(el.innerText).toBe('01:02:03');
      expect(internals.isCreateClockDOMOnce_).toBe(true);
      expect(internals.lastTimeTextStr_).toBe('01:02:03');

      el.appendChild(document.createTextNode('old'));
      internals.timeTextStr = '01:02:04';
      internals.writeClockText_();
      expect(el.childNodes[0].nodeValue).toBe('01:02:04');
      expect(internals.lastTimeTextStr_).toBe('01:02:04');
    });

    it('skips the write when the text is unchanged', () => {
      const el = document.createElement('div');

      internals.dateDOM = el;
      internals.lastTimeTextStr_ = 'same';
      internals.timeTextStr = 'same';
      internals.writeClockText_();

      expect(el.innerText).toBeUndefined();
      expect(internals.isCreateClockDOMOnce_).toBe(false);
    });
  });

  describe('onDateInputChange_', () => {
    it('does nothing while the editor is closed', () => {
      document.body.innerHTML = '<div id="datetime-input" style="display: block"></div>';
      internals.onDateInputChange_();

      expect(document.getElementById('datetime-input')?.style.display).toBe('block');
    });

    it('hides the editor, refreshes the pass overlay and closes the flag after a delay', () => {
      vi.useFakeTimers();
      document.body.innerHTML = '<div id="datetime-input" style="display: block"></div>';
      const updateNextPassOverlay = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ updateNextPassOverlay } as unknown as ReturnType<typeof ServiceLocator.getUiManager>);
      internals.isEditTimeOpen = true;
      internals.onDateInputChange_();

      expect(document.getElementById('datetime-input')?.style.display).toBe('none');
      expect(updateNextPassOverlay).toHaveBeenCalledWith(true);
      expect(internals.isEditTimeOpen).toBe(true);
      vi.advanceTimersByTime(500);
      expect(internals.isEditTimeOpen).toBe(false);
      vi.useRealTimers();
    });

    it('still closes the flag when the ui manager throws and the editor is absent', () => {
      vi.useFakeTimers();
      vi.spyOn(ServiceLocator, 'getUiManager').mockImplementation(() => {
        throw new Error('no ui');
      });
      internals.isEditTimeOpen = true;
      internals.onDateInputChange_();
      vi.advanceTimersByTime(500);

      expect(internals.isEditTimeOpen).toBe(false);
      vi.useRealTimers();
    });
  });

  describe('wireZoneChip_', () => {
    it('opens the chip on focus, closes it on blur and stores a changed zone', () => {
      document.body.innerHTML = '<select id="datetime-zone"></select>';
      const chip = document.getElementById('datetime-zone') as HTMLSelectElement;

      internals.wireZoneChip_();
      chip.add(new Option('NY', 'America/New_York'));

      chip.dispatchEvent(new Event('focus'));
      expect(internals.zoneChipOpen_).toBe(true);
      chip.dispatchEvent(new Event('blur'));
      expect(internals.zoneChipOpen_).toBe(false);

      internals.zoneChipOpen_ = true;
      chip.value = 'America/New_York';
      chip.dispatchEvent(new Event('change'));
      expect(internals.zoneChipOpen_).toBe(false);
      expect(internals.displayZone_).toBe('America/New_York');
      expect(chip.value).toBe('America/New_York');
    });
  });

  describe('uiManagerFinal_', () => {
    it('returns without building anything when the top menu is disabled', () => {
      const prev = settingsManager.plugins.TopMenu;

      settingsManager.plugins.TopMenu = false as never;
      internals.uiManagerFinal_();
      settingsManager.plugins.TopMenu = prev;

      expect(dtm.calendar).toBeUndefined();
    });

    it('clears the nav-wrapper style, builds the calendar and wires the date input change', () => {
      isThisNodeMock.mockReturnValue(false);
      document.body.innerHTML =
        '<div id="nav-wrapper" style="color: red"></div><div id="datetime-input-form"></div><input id="datetime-input-tb"><div id="datetime-input" style="display: block"></div>';
      settingsManager.plugins.TopMenu = {} as never;
      internals.isEditTimeOpen = true;
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ updateNextPassOverlay: vi.fn() } as unknown as ReturnType<typeof ServiceLocator.getUiManager>);

      internals.uiManagerFinal_();

      expect(dtm.calendar).toBeDefined();
      expect(document.getElementById('nav-wrapper')?.getAttribute('style')).toBeFalsy();
      document.getElementById('datetime-input-tb')?.dispatchEvent(new Event('change'));
      expect(document.getElementById('datetime-input')?.style.display).toBe('none');
    });
  });
});
