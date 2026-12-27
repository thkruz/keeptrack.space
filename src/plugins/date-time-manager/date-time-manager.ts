import {
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  FeatureProviders,
  getEl,
  getSensors,
  html,
  isThisNode,
  KeepTrackPlugin,
  keepTrackApi,
  setInnerHtml,
  settingsManager,
  syncSimulationClock,
  type TimeView,
  t7e,
} from '@keeptrack/plugin-api';
import {
  describeZoneAt,
  describeZoneShort,
  formatInTimeZone,
  getDisplayTimeZone,
  getDisplayZoneChoices,
  isUtcZone,
  refreshDisplayTimeZone,
  setDisplayTimeZone,
} from '@keeptrack/plugin-api/catalog';
import { isCatalogOld } from '@keeptrack/plugin-api/internal';
import { registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import { Milliseconds } from 'ootk';
import { Calendar } from './calendar';

export type ClockMode = 'live' | 'oldData' | 'paused' | 'simulated';

/** Live: running at 1x and within 2 s of the wall clock; old data when the catalog is too old for that to be true. Paused: rate 0. Anything else is simulated. */
export const getClockMode = (propRate: number, simulationTimeMs: number, nowMs: number, isOldCatalog = false): ClockMode => {
  if (propRate === 0) {
    return 'paused';
  }
  if (propRate === 1 && Math.abs(simulationTimeMs - nowMs) <= 2000) {
    return isOldCatalog ? 'oldData' : 'live';
  }

  return 'simulated';
};

/** Playback rate as shown beside the clock: "1×", "-4×", "0.5×"; at most two decimals. */
export const formatPlaybackRate = (propRate: number): string => `${Number(propRate.toFixed(2))}×`;

export class DateTimeManager extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['nav-top-center', 'jday', 'datetime', 'datetime-text', 'datetime-status'];

  readonly id = 'DateTimeManager';
  dependencies_ = ['TopMenu'];
  isEditTimeOpen = false;
  private readonly dateTimeContainerId_ = 'datetime';
  private readonly dateTimeInputTbId_ = 'datetime-input-tb';
  private iText: number | null = null;
  private simulationTimeSerialized_: string | null = null;
  /** Reusable empty text string to reduce garbage collection */
  private readonly timeTextStrEmpty_ = '' as const;
  timeTextStr: string = '';
  isCreateClockDOMOnce_ = false;
  dateDOM: HTMLElement | null = null;
  /** Time in Milliseconds the last time sim time was updated */
  private lastTime = 0 as Milliseconds;
  /** Last value written to each DOM node, so we can skip redundant writes that trigger style recalcs every frame */
  private lastDateStr_: string | null = null;
  private lastJdayStr_: string | null = null;
  private lastTimeTextStr_: string | null = null;
  private lastStatusStr_: string | null = null;
  /** Display zone, re-read from storage at most once a second (account sync can change it behind our back). */
  private displayZone_ = 'UTC';
  private displayZoneReadAt_ = 0;
  /** Set once the app is ready: the clock is not redrawn before then (the ready handler draws it). */
  private isAppReady_ = false;
  calendar: Calendar;

  // =========================================================================
  // Lifecycle methods
  // =========================================================================

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerInit, this.uiManagerInit_.bind(this));
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
  }

  addJs(): void {
    super.addJs();

    // Keyboard rate keys in the engine go through the calendar once it exists, so the picker stays in step.
    FeatureProviders.setPropRateControl({
      updatePropRate: (rate: number) => {
        if (!this.calendar) {
          return false;
        }
        this.calendar.updatePropRate(rate);

        return true;
      },
    });

    EventBus.getInstance().on(EventBusEvent.updateDateTime, this.updateDateTime.bind(this));
    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      this.isAppReady_ = true;
      this.updateDateTime(keepTrackApi.getTimeManager().simulationTimeObj);
    });
    EventBus.getInstance().on(EventBusEvent.selectedDateChange, (date: Date) => this.updateDateTime(date));
    EventBus.getInstance().on(EventBusEvent.setSensor, () => this.syncZoneChip_());
    EventBus.getInstance().on(EventBusEvent.resetSensor, () => this.syncZoneChip_());
    registerAccountKeyApplier(StorageKey.DISPLAY_TIME_ZONE, () => this.onRemoteDisplayZone_());
  }

  updateDateTime(date: Date) {
    if (!date || isNaN(date.getTime())) {
      return;
    }

    this.syncDateInput_(date);

    //  Jday isn't initalized right away, so we need to check if it exists
    if (!getEl('jday', true)) {
      return;
    }

    const timeManagerInstance = keepTrackApi.getTimeManager();
    // The date appears once (status line); JDAY is only ever the day of year, so it never repeats the date (#234).
    const jdayStr = settingsManager.isUseJdayOnTopMenu ? `JDAY ${timeManagerInstance.getUTCDayOfYear(timeManagerInstance.simulationTimeObj).toString()}` : '';

    // Only touch the jday DOM on change; setInnerHtml rewrites innerHTML which triggers a style recalc.
    if (jdayStr !== this.lastJdayStr_) {
      setInnerHtml('jday', jdayStr);
      this.lastJdayStr_ = jdayStr;
    }

    const zone = this.readDisplayZone_();

    this.refreshClockText_(zone, timeManagerInstance);

    if (!this.ensureDateDom_()) {
      return;
    }

    this.updateStatus_();

    this.writeClockText_();
  }

  /**
   * Only rewrites the editable date input when the day actually changes (avoids a
   * per-frame style recalc from setting .value with an unchanged string).
   */
  private syncDateInput_(date: Date): void {
    if (!isThisNode()) {
      const dateStr = date.toISOString().split('T')[0]; // Format the date as yyyy-mm-dd

      if (dateStr !== this.lastDateStr_) {
        const dateTimeInputTb = document.getElementById(this.dateTimeInputTbId_) as HTMLInputElement | null;

        if (dateTimeInputTb) {
          dateTimeInputTb.value = dateStr;
          this.lastDateStr_ = dateStr;
        }
      }
    }
  }

  /** Rebuilds the clock text when it was cleared or the simulation time moved more than a second. */
  private refreshClockText_(zone: string, timeManagerInstance: TimeView): void {
    if (!this.simulationTimeSerialized_ || Math.abs(this.lastTime - timeManagerInstance.simulationTimeObj.getTime()) > (1000 as Milliseconds)) {
      this.simulationTimeSerialized_ = timeManagerInstance.simulationTimeObj.toJSON();
      this.timeTextStr = this.timeTextStrEmpty_;
      for (this.iText = 11; this.iText < 20; this.iText++) {
        if (this.iText > 11) {
          this.timeTextStr += this.simulationTimeSerialized_[this.iText - 1];
        }
      }
      if (!isUtcZone(zone)) {
        this.timeTextStr = formatInTimeZone(timeManagerInstance.simulationTimeObj.getTime(), zone).time;
      }

      this.lastTime = timeManagerInstance.simulationTimeObj.getTime() as Milliseconds;
    }
  }

  /** Finds the clock element (avoids a race with the DOM being built); false when it is not there yet. */
  private ensureDateDom_(): boolean {
    if (!this.dateDOM) {
      try {
        this.dateDOM = getEl('datetime-text');
        if (!this.dateDOM) {
          return false;
        }
      } catch {
        errorManagerInstance.debug('Date DOM not found');

        return false;
      }
    }

    return true;
  }

  /**
   * The clock text (HH:MM:SS) only changes once per second, so skip the DOM write
   * otherwise. Writing every frame is what showed up as "Recalculate Style" in the
   * game loop. Update the existing text node in place rather than replacing it.
   */
  private writeClockText_(): void {
    const dateDOM = this.dateDOM as HTMLElement;

    if (this.timeTextStr !== this.lastTimeTextStr_) {
      if (!this.isCreateClockDOMOnce_ || dateDOM.childNodes.length === 0) {
        dateDOM.innerText = this.timeTextStr;
        this.isCreateClockDOMOnce_ = true;
      } else {
        // nodeValue doesn't remove the Node! No unnecessary DOM changes every time the time updates.
        dateDOM.childNodes[0].nodeValue = this.timeTextStr;
      }
      this.lastTimeTextStr_ = this.timeTextStr;
    }
  }

  /** The display zone, refreshed from storage once a second; a change forces the clock text to rebuild. */
  private readDisplayZone_(): string {
    const now = Date.now();

    if (now - this.displayZoneReadAt_ > 1000) {
      this.displayZoneReadAt_ = now;
      const zone = getDisplayTimeZone();

      if (zone !== this.displayZone_) {
        this.displayZone_ = zone;
        this.simulationTimeSerialized_ = null;
        this.syncZoneChip_();
      }
    }

    return this.displayZone_;
  }

  /** IANA zone of the selected sensor (first of a multi-sensor selection), if it has one. */
  private selectedSiteZone_(): string | undefined {
    try {
      return getSensors().currentSensors?.[0]?.timeZone;
    } catch {
      return undefined;
    }
  }

  /** Shows the zone beside the clock: neutral for UTC, caution colour for anything else. */
  private syncZoneChip_(): void {
    const chip = getEl('datetime-zone', true) as HTMLSelectElement | null;

    if (!chip) {
      return;
    }
    const zone = this.displayZone_;

    const nowMs = keepTrackApi.getTimeManager().simulationTimeObj.getTime();
    // #404/#455: every option carries its full name; on a phone the closed chip shows the abbreviations (data-short) and
    // the open list shows the full names, so zones sharing an abbreviation (CST, IST) stay distinguishable.
    chip.replaceChildren(
      ...getDisplayZoneChoices(zone, this.selectedSiteZone_()).map((z) => {
        const full = isUtcZone(z) ? 'UTC' : describeZoneAt(nowMs, z);
        const option = document.createElement('option');

        option.value = z;
        option.title = full;
        option.dataset.full = full;
        option.dataset.short = describeZoneShort(nowMs, z);
        option.textContent = full;

        return option;
      })
    );
    chip.value = zone;
    chip.dataset.zone = isUtcZone(zone) ? 'utc' : 'other';
    // #318: the active zone stays readable even where the select is narrow
    chip.title = isUtcZone(zone) ? 'UTC' : describeZoneAt(keepTrackApi.getTimeManager().simulationTimeObj.getTime(), zone);
    this.setZoneChipOpen_(chip, this.zoneChipOpen_);
  }

  /** True while the phone zone list is open (option texts are full names then). */
  private zoneChipOpen_ = false;

  /**
   * #455: closed on a phone, option texts are abbreviations so the chip stays narrow; open (or wide screens), full names.
   * The selected option keeps its abbreviation on a phone even while open, because the chip renders its text and a full
   * name would be cut mid-string in the pinned width. The width is pinned while open so the chip does not grow.
   */
  private setZoneChipOpen_(chip: HTMLSelectElement, open: boolean): void {
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches;

    if (open && narrow && !chip.style.width) {
      chip.style.width = `${chip.offsetWidth}px`;
    } else if (!open) {
      chip.style.width = '';
    }
    this.zoneChipOpen_ = open;
    Array.from(chip.options).forEach((o) => {
      this.setZoneOptionText_(o, narrow, open);
    });
  }

  /** Sets one zone option to its abbreviation or full name; writes only when the text changes. */
  private setZoneOptionText_(o: HTMLOptionElement, narrow: boolean, open: boolean): void {
    const short = narrow && (!open || o.selected);
    const text = (short ? o.dataset.short : o.dataset.full) ?? o.textContent ?? '';

    if (o.textContent !== text) {
      o.textContent = text;
    }
  }

  /** Writes "YYYY-MM-DD UTC · LIVE|OLD DATA|PAUSED|SIMULATED" (plus the playback rate when simulated) under the clock; skips the DOM write unless the text changed. */
  private updateStatus_(): void {
    const statusEl = getEl('datetime-status', true);

    if (!statusEl) {
      return;
    }
    const timeManagerInstance = keepTrackApi.getTimeManager();
    const simMs = timeManagerInstance.simulationTimeObj.getTime();
    const mode = getClockMode(timeManagerInstance.propRate, simMs, Date.now(), isCatalogOld());
    const label = t7e(`plugins.DateTimeManager.clock.${mode}` as Parameters<typeof t7e>[0]);
    // Paused and live states say it all; a simulated clock also shows its rate so a raised rate is never invisible.
    const rate = mode === 'simulated' ? ` · ${formatPlaybackRate(timeManagerInstance.propRate)}` : '';
    const zone = this.displayZone_;
    const day = isUtcZone(zone) ? timeManagerInstance.simulationTimeObj.toISOString().slice(0, 10) : formatInTimeZone(simMs, zone).date;
    // The zone is named once, by the chip next to this line (#234), so it is not repeated here.
    const text = `${day} · ${label}${rate}`;

    if (text !== this.lastStatusStr_) {
      // The date sits in its own span so a phone can drop it and keep the mode label on the one row (#234).
      const dayEl = document.createElement('span');

      dayEl.className = 'datetime-status-day';
      dayEl.textContent = `${day} · `;
      statusEl.replaceChildren(dayEl, document.createTextNode(`${label}${rate}`));
      statusEl.dataset.mode = mode;
      this.lastStatusStr_ = text;
    }
  }

  private closePickerForPopover_(): void {
    if (this.calendar?.isPickerVisible) {
      this.calendar.hideDatePicker();
    }
    const datetimeInput = getEl('datetime-input', true);

    if (datetimeInput) {
      datetimeInput.style.display = 'none';
    }
    this.isEditTimeOpen = false;
  }

  datetimeTextClick(): void {
    const timeManagerInstance = keepTrackApi.getTimeManager();

    // Refresh the sim time first: the copy below must be the clock the header shows, not the last drawn frame's.
    syncSimulationClock({ propagate: true });
    const simulationDateObj = new Date(timeManagerInstance.simulationTimeObj);

    this.updateDateTime(simulationDateObj);
    this.calendar.setDate(simulationDateObj);
    this.calendar.toggleDatePicker();

    const datetimeInput = getEl('datetime-input');

    if (this.isEditTimeOpen) {
      if (datetimeInput) {
        datetimeInput.style.display = 'none';
      }
      this.isEditTimeOpen = false;
    } else {
      const datetimeInputTb = getEl(this.dateTimeInputTbId_);

      if (datetimeInput && datetimeInputTb) {
        datetimeInput.style.display = 'block';
        (datetimeInputTb as HTMLInputElement).focus();
        this.isEditTimeOpen = true;
      }
    }
  }

  private uiManagerInit_() {
    const NavWrapper = getEl('nav-wrapper');

    NavWrapper?.insertAdjacentHTML(
      'afterbegin',
      html`
        <div id="nav-top-center">
          <div id="jday"></div>
          <div id="${this.dateTimeContainerId_}">
            <div id="datetime-text" class="waves-effect waves-light"></div>
            <div id="datetime-status" role="status" aria-live="off"></div>
            <select id="datetime-zone" class="browser-default" aria-label="Time zone for the clock and tables" data-zone="utc"><option value="UTC">UTC</option></select>
            <div id="datetime-input">
              <form id="datetime-input-form">
                <input type="text" id="${this.dateTimeInputTbId_}" readonly="true" />
              </form>
            </div>
          </div>
        </div>`
    );
  }

  private uiManagerFinal_() {
    if (!settingsManager.plugins.TopMenu) {
      return;
    }

    const NavWrapper = getEl('nav-wrapper');
    // Remove the styling from nav-wrapper

    if (NavWrapper) {
      NavWrapper.style = '';
    }

    this.calendar = new Calendar('datetime-input-form');

    document.getElementById('datetime-text')?.addEventListener('click', this.datetimeTextClick.bind(this));
    // The phone VCR popover and the date picker never show together (#388).
    this.scope_.listen(document, 'kt-vcr-popover-open', () => this.closePickerForPopover_());

    this.wireZoneChip_();

    const datetimeInputTb = document.getElementById(this.dateTimeInputTbId_);

    if (datetimeInputTb && !isThisNode()) {
      datetimeInputTb.addEventListener('change', () => this.onDateInputChange_());
    }
  }

  private wireZoneChip_(): void {
    this.displayZone_ = getDisplayTimeZone();
    this.syncZoneChip_();
    window.matchMedia?.('(max-width: 639px)')?.addEventListener?.('change', () => this.syncZoneChip_());
    const zoneChip = document.getElementById('datetime-zone') as HTMLSelectElement | null;

    (['focus', 'pointerdown', 'touchstart'] as const).forEach((evt) => zoneChip?.addEventListener(evt, () => this.setZoneChipOpen_(zoneChip, true), { passive: true }));
    zoneChip?.addEventListener('blur', () => this.setZoneChipOpen_(zoneChip, false));
    document.getElementById('datetime-zone')?.addEventListener('change', (e) => {
      this.zoneChipOpen_ = false;
      this.displayZone_ = setDisplayTimeZone((e.target as HTMLSelectElement).value);
      this.displayZoneReadAt_ = Date.now();
      this.simulationTimeSerialized_ = null;
      this.syncZoneChip_();
      this.updateDateTime(keepTrackApi.getTimeManager().simulationTimeObj);
    });
  }

  /**
   * An account sync replaced the saved display zone: re-announce it through setDisplayTimeZone (the chip's own path,
   * which tells every zone listener) and redraw the clock in it. Before the app is ready the time manager may not
   * exist yet; the ready handler draws the clock in the stored zone then.
   */
  private onRemoteDisplayZone_(): void {
    this.displayZone_ = refreshDisplayTimeZone();
    this.displayZoneReadAt_ = Date.now();
    this.simulationTimeSerialized_ = null;
    this.syncZoneChip_();
    if (!this.isAppReady_) {
      return;
    }
    this.updateDateTime(keepTrackApi.getTimeManager().simulationTimeObj);
  }

  private onDateInputChange_(): void {
    if (this.isEditTimeOpen) {
      const datetimeInputElement = document.getElementById('datetime-input');

      if (datetimeInputElement) {
        datetimeInputElement.style.display = 'none';
      }
      setTimeout(() => {
        this.isEditTimeOpen = false;
      }, 500);

      try {
        const uiManagerInstance = keepTrackApi.getUiManager();

        uiManagerInstance.updateNextPassOverlay(true);
      } catch {
        // Intentionally ignored
      }
    }
  }
}
