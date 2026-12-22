import { ServiceLocator } from '@app/engine/core/service-locator';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Internals = {
  calendar: { isPickerVisible: boolean; hideDatePicker: () => void; setDate: (d: Date) => void; toggleDatePicker: () => void };
  isEditTimeOpen: boolean;
  closePickerForPopover_: () => void;
};

describe('DateTimeManager picker helpers', () => {
  let dtm: DateTimeManager;
  let i: Internals;

  beforeEach(() => {
    (DateTimeManager.prototype as unknown as { uiManagerFinal_: () => void }).uiManagerFinal_ = vi.fn();
    setupStandardEnvironment([TopMenu]);
    dtm = new DateTimeManager();
    i = dtm as unknown as Internals;
    i.calendar = { isPickerVisible: false, hideDatePicker: vi.fn(), setDate: vi.fn(), toggleDatePicker: vi.fn() };
    document.body.innerHTML = '<div id="datetime-input" style="display:block"><input id="datetime-input-tb"></div>';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('closePickerForPopover_', () => {
    it('hides a visible picker, hides the input and clears the edit flag', () => {
      i.calendar.isPickerVisible = true;
      i.isEditTimeOpen = true;

      i.closePickerForPopover_();

      expect(i.calendar.hideDatePicker).toHaveBeenCalledTimes(1);
      expect(document.getElementById('datetime-input')!.style.display).toBe('none');
      expect(i.isEditTimeOpen).toBe(false);
    });

    it('leaves a hidden picker alone and tolerates a missing input element', () => {
      document.body.innerHTML = '';
      i.isEditTimeOpen = true;

      i.closePickerForPopover_();

      expect(i.calendar.hideDatePicker).not.toHaveBeenCalled();
      expect(i.isEditTimeOpen).toBe(false);
    });
  });

  describe('datetimeTextClick', () => {
    const timeManager = {
      calculateSimulationTime: vi.fn(),
      update: vi.fn(),
      synchronize: vi.fn(),
      simulationTimeObj: new Date('2026-01-02T03:04:05Z'),
    };

    beforeEach(() => {
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
      vi.spyOn(dtm, 'updateDateTime').mockImplementation(() => undefined);
    });

    it('refreshes the clock, syncs the calendar and opens the text input', () => {
      i.isEditTimeOpen = false;
      document.getElementById('datetime-input')!.style.display = 'none';

      dtm.datetimeTextClick();

      expect(timeManager.calculateSimulationTime).toHaveBeenCalled();
      expect(timeManager.synchronize).toHaveBeenCalled();
      expect(i.calendar.setDate).toHaveBeenCalledWith(new Date('2026-01-02T03:04:05Z'));
      expect(i.calendar.toggleDatePicker).toHaveBeenCalledTimes(1);
      expect(document.getElementById('datetime-input')!.style.display).toBe('block');
      expect(document.activeElement).toBe(document.getElementById('datetime-input-tb'));
      expect(i.isEditTimeOpen).toBe(true);
    });

    it('closes the text input when it is already open', () => {
      i.isEditTimeOpen = true;

      dtm.datetimeTextClick();

      expect(document.getElementById('datetime-input')!.style.display).toBe('none');
      expect(i.isEditTimeOpen).toBe(false);
    });
  });
});
