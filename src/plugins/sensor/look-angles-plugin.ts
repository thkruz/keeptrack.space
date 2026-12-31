import {
  type ClickDragOptions,
  DetailedSensor,
  dateFormat,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  FocusTarget,
  fileExcelPng,
  GetSatType,
  getEl,
  html,
  type IHelpConfig,
  jumpToTime,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  saveXlsx,
  showLoading,
  type TimeView,
  t7e,
} from '@keeptrack/plugin-api';
import { refinePassEdgeMs, refinePeakMs, SatMath, SensorMath, type TearrData, TearrType } from '@keeptrack/plugin-api/analysis';
import { OemSatellite } from '@keeptrack/plugin-api/catalog';
import tableChartPng from '@public/img/icons/table-chart.png';
// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
import { BaseObject, Degrees, Kilometers, Satellite, TemeVec3 } from 'ootk';
import { computeFraming, describeFraming, parseExposureStart } from './look-angles-framing';
import './look-angles.css';
import { burnStartNote, getSensors, lastBurnMs } from '@keeptrack/plugin-api';

/**
 * One Look Angles row. Three states are kept apart: above the horizon (geometric, in the sensor's view), satellite
 * sunlit, and optically visible (above horizon, sunlit and site Sun below SensorMath.SITE_DARK_SUN_EL_DEG).
 * `opticalVisible` is undefined for non-optical sensors, which get no optical verdict.
 */
type LookAngleData = TearrData & { sunlit?: boolean | null; opticalVisible?: boolean; inProgress?: boolean; passRiseMs?: number };

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.LookAnglesPlugin.${key}` as Parameters<typeof t7e>[0]);

/** Seconds of look-angle search: to the OEM stop time, or the configured number of days. */
export const lookSpanSeconds = (sat: Satellite, isOemSat: boolean, timeManagerInstance: TimeView, lengthOfLookAnglesDays: number): number =>
  isOemSat
    ? Math.max(0, ((sat as unknown as OemSatellite).header.STOP_TIME.getTime() - timeManagerInstance.simulationTimeObj.getTime()) / 1000)
    : lengthOfLookAnglesDays * 24 * 60 * 60;

/** Milliseconds from the clock to the start of a look-angle search: 0, or the time to the last burn of a maneuvered copy. */
export const lookStartOffsetMs = (sat: Satellite, timeManagerInstance: TimeView): number =>
  Math.max(0, (lastBurnMs(sat.sccNum) ?? 0) - timeManagerInstance.simulationTimeObj.getTime());

/** Shows the note that a maneuvered copy is only valid from its last burn, or hides it. */
export const updateBurnNote = (elementId: string, sat: Satellite | null): void => {
  const el = getEl(elementId, true);

  if (el) {
    el.textContent = sat ? burnStartNote(sat.sccNum, keepTrackApi.getTimeManager().simulationTimeObj.getTime()) : '';
    el.style.display = el.textContent ? '' : 'none';
  }
};

/**
 * Compact UTC stamp (`YYYYMMDDTHHMMSSZ`) for export file names, built from a look-angle
 * `time` string (`yyyy-mm-dd HH:MM:ss`, already UTC). Returns '' when the input has no full date.
 */
export const compactUtcStamp = (time: string | undefined): string => {
  const digits = (time ?? '').replace(/\D/gu, '').slice(0, 14);

  if (digits.length < 14) {
    return '';
  }

  return `${digits.slice(0, 8)}T${digits.slice(8, 14)}Z`;
};

/** Makes a string safe for a download file name (no spaces, slashes or parentheses). */
export const fileSafeName = (name: string): string =>
  name
    .replace(/[^\w.-]+/gu, '_')
    .replace(/_+/gu, '_')
    .replace(/^_|_$/gu, '');

/** Rounds to a fixed number of decimals and keeps the value numeric, so XLSX writes a number cell. */
export const roundOrNull = (value: number | null | undefined, decimals: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(decimals)) : null;

type PassPeak_ = { ms: number; el: number; rng: Kilometers | null | undefined; az: Degrees | null | undefined };

export class LookAnglesPlugin extends KeepTrackPlugin {
  readonly id = 'LookAnglesPlugin';
  private lastActionKey_ = '';
  dependencies_ = [];

  menuMode: MenuMode[] = [MenuMode.SENSORS, MenuMode.ALL];

  /**
   * Flag to determine if the look angles should only show rise and set times
   */
  private isRiseSetOnly_ = true;
  /**
   * The interval between each line of look angles
   */
  private angleCalculationInterval_ = 30;
  /**
   * The length of time to calculate look angles for
   */
  private lengthOfLookAngles_ = 2;

  /**
   * The last look angles array
   */
  private lastlooksArray_: LookAngleData[];

  isRequireSatelliteSelected = true;
  isRequireSensorSelected = true;

  bottomIconImg = tableChartPng;
  bottomIconCallback: () => void = () => {
    this.refreshSideMenuData_();
  };

  isIconDisabledOnLoad = true;
  isIconDisabled = true;

  dragOptions: ClickDragOptions = {
    isDraggable: true,
    minWidth: 500,
    maxWidth: 800,
  };

  sideMenuElementName: string = 'look-angles-menu';
  sideMenuElementHtml: string = html`
    <section class="kt-section">
      <div id="looks-title" class="kt-section-label">${l('sections.results')}</div>
      <table id="looks" class="la-table center-align"></table>
      <p id="looks-burn-note" class="la-optical-note" style="display: none;"></p>
      <p id="looks-optical-note" class="la-optical-note" style="display: none;"></p>
    </section>`;
  sideMenuSecondaryHtml = html`
    <section class="kt-section">
      <div class="kt-section-label">${l('sections.settings')}</div>
      <div class="switch la-switch-row">
          <label>
              <input id="settings-riseset" type="checkbox" checked="true" />
              <span class="lever"></span>
              ${l('settings.showRiseSetOnly')}
          </label>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
            <input id="look-angles-length" value="2" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('settings.calculationLengthTooltip')}" />
            <label for="look-angles-length" class="active">${l('settings.calculationLength')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
            <input id="look-angles-interval" value="30" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('settings.intervalTooltip')}" />
            <label for="look-angles-interval" class="active">${l('settings.interval')}</label>
        </div>
      </div>
    </section>
    <section class="kt-section">
      <div class="kt-section-label">${l('framing.section')}</div>
      <div class="kt-field-row">
        <div class="input-field col s12">
            <input id="look-angles-exposure-start" value="" type="text" placeholder="${l('framing.startPlaceholder')}" data-position="bottom" data-delay="50" data-tooltip="${l('framing.startTooltip')}" />
            <label for="look-angles-exposure-start" class="active">${l('framing.start')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
            <input id="look-angles-exposure-length" value="30" type="text" data-position="bottom" data-delay="50" />
            <label for="look-angles-exposure-length" class="active">${l('framing.length')}</label>
        </div>
      </div>
      <p id="look-angles-framing-result" class="la-optical-note"></p>
    </section>`;
  downloadIconSrc = fileExcelPng;
  downloadIconCb = () => {
    const sensor = getSensors().getSensor();

    if (!this.lastlooksArray_) {
      this.refreshSideMenuData_();
    }

    // An empty result (satellite never visible) has nothing to export; a header-only workbook would mislead.
    if (!this.lastlooksArray_ || this.lastlooksArray_.length === 0) {
      errorManagerInstance.warn(l('msgs.noLookAnglesToDownload'));

      return;
    }

    // Prepare lastlooksArray_ for CSV
    let sensorDisplayName: string;

    if (sensor) {
      if (sensor.system) {
        sensorDisplayName = `${sensor.system} (${sensor.name})`;
      } else {
        sensorDisplayName = sensor.name;
      }
    } else {
      sensorDisplayName = 'Unknown Sensor';
    }

    const lookAnglesSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT) as Satellite;

    saveXlsx(
      LookAnglesPlugin.buildExportRows_(this.lastlooksArray_, sensorDisplayName, this.readFramingInput_()),
      LookAnglesPlugin.buildExportFileName_(sensorDisplayName, `${lookAnglesSat.sccNum6 ?? lookAnglesSat.sccNum}`, this.lastlooksArray_[0]?.time)
    );
  };

  /** The exposure window typed in the Framing plan section, or null when it is blank or unreadable. */
  private readFramingInput_(): { startMs: number; lengthSec: number } | null {
    const startText = (getEl('look-angles-exposure-start', true) as HTMLInputElement | null)?.value ?? '';
    const lengthText = (getEl('look-angles-exposure-length', true) as HTMLInputElement | null)?.value ?? '';
    const startMs = parseExposureStart(startText, keepTrackApi.getTimeManager().simulationTimeObj.getTime());
    const lengthSec = Number.parseFloat(lengthText);

    if (!Number.isFinite(startMs) || !Number.isFinite(lengthSec) || lengthSec <= 0) {
      return null;
    }

    return { startMs, lengthSec };
  }

  /** True when something is typed in Exposure start but it cannot be parsed. */
  private hasUnreadableExposureStart_(): boolean {
    const startText = ((getEl('look-angles-exposure-start', true) as HTMLInputElement | null)?.value ?? '').trim();

    return startText !== '' && !Number.isFinite(parseExposureStart(startText, keepTrackApi.getTimeManager().simulationTimeObj.getTime()));
  }

  /** Recompute the in-frame seconds for the exposure window against the rows now in the table. */
  private updateFraming_(): void {
    const out = getEl('look-angles-framing-result', true);

    if (!out) {
      return;
    }
    const input = this.readFramingInput_();

    if (!input || !this.lastlooksArray_) {
      out.textContent = this.hasUnreadableExposureStart_() ? l('framing.startInvalid') : '';

      return;
    }
    const result = computeFraming(
      LookAnglesPlugin.firstSensorRows_(this.lastlooksArray_, LookAnglesPlugin.firstSelectedSensorName_()),
      input.startMs,
      input.lengthSec,
      this.isRiseSetOnly_ ? undefined : this.angleCalculationInterval_
    );

    out.textContent = describeFraming(result, {
      inFrame: l('framing.inFrame'),
      enters: l('framing.enters'),
      leaves: l('framing.leaves'),
      none: l('framing.none'),
    });
  }

  /**
   * Framing is computed for the first selected sensor only: rows of several sensors interleave their rise and set
   * edges, which would pair edges from different sensors. The first sensor is named by the selection, not by the rows:
   * when it has no passes the result is empty instead of falling to the next sensor's rows. Without a selection the
   * first row's sensor is used.
   */
  private static firstSensorRows_(looks: LookAngleData[], firstName?: string): LookAngleData[] {
    const first = firstName ?? looks[0]?.objName;

    return looks.filter((look) => look.objName === first);
  }

  /** objName of the first selected sensor, which is the name its rows carry. */
  private static firstSelectedSensorName_(): string | undefined {
    const first = getSensors().currentSensors?.[0];

    return first?.objName;
  }

  /** Export rows. Numeric columns stay numbers (not toFixed strings) so the XLSX has number cells. */
  private static buildExportRows_(
    looks: LookAngleData[],
    sensorDisplayName: string,
    framing: { startMs: number; lengthSec: number } | null = null
  ): Record<string, string | number | boolean | null>[] {
    const durations = LookAnglesPlugin.passDurations_(looks);

    const rows: Record<string, string | number | boolean | null>[] = looks.map((look, idx) => ({
      Time: dateFormat(look.time, 'isoDateTime', false),
      Type: LookAnglesPlugin.tearrTypeToString_(look.type, look.inProgress),
      'Time in view (s)': durations[idx],
      Azimuth: roundOrNull(look.az, 1),
      Elevation: roundOrNull(look.el, 1),
      Range: roundOrNull(look.rng, 1),
      Sensor: look.objName || sensorDisplayName,
      sunlit: look.sunlit ?? '',
      opticalVisible: look.opticalVisible ?? '',
      'Exposure length (s)': '',
    }));

    if (framing) {
      const result = computeFraming(LookAnglesPlugin.firstSensorRows_(looks, LookAnglesPlugin.firstSelectedSensorName_()), framing.startMs, framing.lengthSec);

      rows.push({
        Time: dateFormat(new Date(framing.startMs).toISOString(), 'isoDateTime', false),
        Type: l('framing.section'),
        'Time in view (s)': result.inFrameSec,
        Azimuth: null,
        Elevation: null,
        Range: null,
        Sensor: sensorDisplayName,
        sunlit: '',
        opticalVisible: '',
        'Exposure length (s)': framing.lengthSec,
      });
    }

    return rows;
  }

  /**
   * Seconds inside the sensor's field of view for each row. A Set row carries the time since the
   * Rise row of the same pass; every other row (and a Set with no Rise, e.g. an in-progress pass) is null.
   */
  private static passDurations_(looks: LookAngleData[]): (number | null)[] {
    const toMs = (time: string): number => Date.parse(/z$/iu.test(time) ? time.replace(' ', 'T') : `${time.replace(' ', 'T')}Z`);
    let riseMs: number | null = null;

    return looks.map((look) => {
      if (look.inProgress) {
        // A pass under way at the start time: its true rise (searched back) when known, else the row's own time
        riseMs = look.passRiseMs ?? toMs(look.time);

        return null;
      }
      if (look.type === TearrType.RISE) {
        riseMs = toMs(look.time);

        return null;
      }
      if (look.type === TearrType.SET && riseMs !== null) {
        const seconds = Math.round((toMs(look.time) - riseMs) / 1000);

        riseMs = null;

        return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
      }

      return null;
    });
  }

  /**
   * File name for a look-angles export: sensor, object, and the UTC start time of the first
   * row, so successive pass exports for the same object no longer overwrite each other.
   */
  private static buildExportFileName_(sensorName: string, objId: string, firstTime: string | undefined): string {
    const stamp = compactUtcStamp(firstTime);
    const parts = [fileSafeName(sensorName) || 'unk', fileSafeName(objId) || 'unk'];

    if (stamp) {
      parts.push(stamp);
    }
    parts.push('look-angles');

    return parts.join('-');
  }
  sideMenuSecondaryOptions = {
    width: 300,
    zIndex: 3,
  };

  getHelpConfig(): IHelpConfig {
    return {
      title: l('title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: l('help.overview'),
          image: {
            src: 'img/help/look-angles/look-angles-menu.png',
            alt: l('help.imgAlt'),
            caption: l('help.imgCaption'),
          },
        },
        {
          heading: l('help.readingHeading'),
          content: l('help.reading'),
        },
        {
          heading: t7e('help.howToUse'),
          content: l('help.howToUse'),
        },
      ],
      tips: [l('help.tip1'), l('help.tip2')],
    };
  }

  addHtml(): void {
    super.addHtml();
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      getEl('look-angles-menu')?.classList.add('kt-ui-v13');
      getEl('look-angles-menu-secondary')?.classList.add('kt-ui-v13');

      getEl('look-angles-length')!.addEventListener('change', () => {
        this.lengthOfLookAngles_ = parseFloat((<HTMLInputElement>getEl('look-angles-length')).value);
        this.refreshSideMenuData_();
      });

      getEl('look-angles-interval')!.addEventListener('change', () => {
        this.angleCalculationInterval_ = parseInt((<HTMLInputElement>getEl('look-angles-interval')).value);
        this.refreshSideMenuData_();
      });

      getEl('look-angles-exposure-start')?.addEventListener('change', () => this.updateFraming_());
      getEl('look-angles-exposure-length')?.addEventListener('change', () => this.updateFraming_());

      getEl('settings-riseset')!.addEventListener('change', this.settingsRisesetChange_.bind(this));

      const sat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

      this.checkIfCanBeEnabled_(sat);
    });

    EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject) => {
      this.checkIfCanBeEnabled_(obj);
    });

    EventBus.getInstance().on(EventBusEvent.resetSensor, () => {
      this.checkIfCanBeEnabled_(null);
    });
  }

  addJs(): void {
    super.addJs();
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, () => {
      this.refreshSideMenuData_();
    });
  }

  private checkIfCanBeEnabled_(obj: BaseObject | null) {
    if (obj?.isSatellite() && getSensors().isSensorSelected()) {
      this.setBottomIconToEnabled();
      if (this.isMenuButtonActive && obj) {
        this.getlookangles_(obj as Satellite);
      }
    } else {
      if (this.isMenuButtonActive) {
        this.closeSideMenu();
      }
      this.setBottomIconToDisabled();
    }
  }

  private refreshSideMenuData_(): void {
    if (this.isMenuButtonActive) {
      showLoading(() => {
        const obj = FocusTarget.getInstance().getPrimaryObject(GetSatType.EXTRA_ONLY);

        if (!obj.isSatellite()) {
          return;
        }
        this.getlookangles_(obj as Satellite);
      });
    }
  }

  private static resolveLookSensors_(sensors?: DetailedSensor[]): DetailedSensor[] | null {
    if (sensors) {
      return sensors;
    }

    const sensorManagerInstance = getSensors();

    // Error Checking
    if (!sensorManagerInstance.isSensorSelected()) {
      errorManagerInstance.debug('satellite.getlookangles requires a sensor to be set!');

      return null;
    }

    return [...sensorManagerInstance.currentSensors];
  }

  private getTearrAt_(sat: Satellite, isOemSat: boolean, now: Date, sensors: DetailedSensor[], riseSetOnly: boolean, isMaxElFound: boolean): TearrData {
    return isOemSat
      ? (sat as unknown as OemSatellite).getTearData(now, sensors, riseSetOnly, isMaxElFound)
      : SensorMath.getTearData(now, sat.satrec, sensors, riseSetOnly, isMaxElFound);
  }

  private static annotateLighting_(looksPass: LookAngleData, sat: Satellite, isOemSat: boolean, now: Date, sensors: DetailedSensor[]): void {
    const satPos = isOemSat ? (sat as unknown as OemSatellite).eci(now)?.position : SatMath.getEci(sat, now).position;
    const lighting = SensorMath.getLightingState(satPos as TemeVec3 | undefined, sensors[0], now);

    looksPass.sunlit = lighting.sunlit;
    if (SensorMath.isOpticalSensor(sensors[0])) {
      // Every row the sensor reports is in its field of view (minEl may be below 0), as in Multi-Sensor
      looksPass.opticalVisible = SensorMath.getOpticalVerdict(true, lighting);
    }
  }

  /** Append the row(s) for one pass sample and return the updated "max elevation found" flag. */
  private static pushLookByType_(looksArray: LookAngleData[], looksPass: LookAngleData, isMaxElFound: boolean): boolean {
    switch (looksPass.type) {
      case TearrType.RISE:
      case TearrType.SET:
        looksArray.push(looksPass);

        return false;
      case TearrType.MAX_EL:
        looksArray.push(looksPass);

        return true;
      case TearrType.RISE_AND_MAX_EL:
        looksArray.push({ ...looksPass, type: TearrType.RISE });
        // The mask flag belongs to the rise edge only
        looksArray.push({ ...looksPass, type: TearrType.MAX_EL, maskLimited: false });

        return true;
      case TearrType.MAX_EL_AND_SET:
        looksArray.push({ ...looksPass, type: TearrType.MAX_EL, maskLimited: false });
        looksArray.push({ ...looksPass, type: TearrType.SET });

        return false;
      default:
        looksArray.push(looksPass);

        return isMaxElFound;
    }
  }

  /** Look angle rows for one sensor, sorted by time. Rows carry the sensor's objName. */
  private getLooksForSensor_(sat: Satellite, sensor: DetailedSensor, isOemSat: boolean, maxSeconds: number, lookanglesInterval: number): LookAngleData[] {
    const timeManagerInstance = keepTrackApi.getTimeManager();
    const looksArray = <LookAngleData[]>[];
    const startOffsetMs = lookStartOffsetMs(sat, timeManagerInstance);
    const search = SensorMath.planPassSearch(isOemSat ? null : sat.satrec, sensor, lookanglesInterval);
    let isMaxElFound = false;

    for (let i = 0; i < maxSeconds; i += search.step) {
      const now = timeManagerInstance.getOffsetTimeObj(startOffsetMs + i * 1000); // Offset in seconds (msec * 1000)
      const tearrData = this.getTearrAt_(sat, isOemSat, now, [sensor], this.isRiseSetOnly_, isMaxElFound);
      const looksPass: LookAngleData = { ...tearrData };

      if (looksPass.time !== '') {
        LookAnglesPlugin.annotateLighting_(looksPass, sat, isOemSat, now, [sensor]);
        // Update the table with looks for this 5 second chunk and then increase table counter by 1
        isMaxElFound = LookAnglesPlugin.pushLookByType_(looksArray, looksPass, isMaxElFound);
        // The rise or peak can also be the last visible sample in a narrow fence.
        // The event classifier gives these priority over set. Check the next sample
        // only for those events so a short pass cannot run into the next day.
        if (
          this.isRiseSetOnly_ &&
          (looksPass.type === TearrType.RISE || isMaxElFound) &&
          !this.getTearrAt_(sat, isOemSat, new Date(now.getTime() + 1000), [sensor], false, false).inView
        ) {
          const type = isMaxElFound ? TearrType.SET : TearrType.MAX_EL_AND_SET;

          isMaxElFound = LookAnglesPlugin.pushLookByType_(looksArray, { ...looksPass, type, maskLimited: false }, isMaxElFound);
        }
      }
      // Rise and set rows leave the time empty in view as well; nothing is skipped there, because the fan is already reached
      if (search.isFan && looksPass.time === '') {
        const rae = isOemSat ? (sat as unknown as OemSatellite).getRae(now, sensor) : SatMath.getRae(now, sat.satrec, sensor, true);

        i += search.skipAfter(rae ?? {});
      }
      if (looksArray.length >= 1500) {
        // Maximum of 1500 lines per sensor in the look angles table
        break; // No more updates to the table (Prevent GEO object slowdown)
      }
    }

    looksArray.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
    if (this.isRiseSetOnly_) {
      this.addInProgressRow_(looksArray, sat, [sensor], isOemSat);
    }

    return looksArray;
  }

  private getlookangles_(sat: Satellite, sensors?: DetailedSensor[]): TearrData[] {
    const timeManagerInstance = keepTrackApi.getTimeManager();

    const resolvedSensors = LookAnglesPlugin.resolveLookSensors_(sensors);

    if (!resolvedSensors) {
      return [];
    }
    sensors = resolvedSensors;

    // Set default timing settings. These will be changed to find look angles at different times in future.

    /*
     * const orbitalPeriod = MINUTES_PER_DAY / ((satrec.no * MINUTES_PER_DAY) / TAU); // Seconds in a day divided by mean motion
     * Use custom interval unless doing rise/set lookangles - then use 1 second
     */
    const lookanglesInterval = this.isRiseSetOnly_ ? 1 : this.angleCalculationInterval_;

    const isOemSat = sat instanceof OemSatellite;

    // Cap loop to OEM ephemeris end time so we don't propagate beyond available data
    const maxSeconds = lookSpanSeconds(sat, isOemSat, timeManagerInstance, this.lengthOfLookAngles_);

    // One block of rows per selected sensor (each sorted by time), in selection order
    const looksArray = <LookAngleData[]>[];

    for (const sensor of sensors) {
      looksArray.push(...this.getLooksForSensor_(sat, sensor, isOemSat, maxSeconds, lookanglesInterval));
    }

    this.lastlooksArray_ = looksArray;
    this.updateFraming_();
    updateBurnNote('looks-burn-note', sat);

    // Populate the Side Menu
    this.populateSideMenuTable_(looksArray);
    LookAnglesPlugin.setTitle_(sat, sensors[0], sensors.length > 1 ? sensors.length : 0);
    this.emitActionUsed_(sat, sensors);

    return looksArray;
  }

  /**
   * Rise/set mode only reports edges, so a pass already under way at the start time has no Rise row
   * and the table would not say the satellite is in view now. Prepend an "In view now" row at the start time.
   */
  private static isRiseRow_(first: LookAngleData | undefined): boolean {
    return !!first && (first.type === TearrType.RISE || first.type === TearrType.RISE_AND_MAX_EL);
  }

  private addInProgressRow_(looksArray: LookAngleData[], sat: Satellite, sensors: DetailedSensor[], isOemSat: boolean): void {
    const first = looksArray[0];

    if (LookAnglesPlugin.isRiseRow_(first)) {
      return; // The pass starts inside the window; its Rise row already says so
    }

    const startOffsetMs = lookStartOffsetMs(sat, keepTrackApi.getTimeManager());
    const start = keepTrackApi.getTimeManager().getOffsetTimeObj(startOffsetMs);
    const probe = this.getTearrAt_(sat, isOemSat, start, sensors, false, false);

    if (!probe || probe.time === '' || !probe.inView) {
      return;
    }
    const row: LookAngleData = { ...probe, type: undefined, inProgress: true };

    LookAnglesPlugin.annotateLighting_(row, sat, isOemSat, start, sensors);
    // A copy was not on this orbit before its burn, so there is no earlier rise to look for.
    if (!isOemSat && startOffsetMs === 0) {
      this.applyTruePassStart_(looksArray, row, sat, sensors[0], start);
    }
    looksArray.unshift(row);
  }

  /**
   * For a pass already under way: search back (5 s steps, up to 30 min) for the true rise and the pass maximum.
   * A descending object makes the first forward sample read as "Max El" at the current position, so that row is
   * replaced by the true peak (placed right after the In view now row). The rise time is kept on the in-progress
   * row so the Set row can show a duration.
   */
  private static searchPassBack_(
    startMs: number,
    stepMs: number,
    getAer: (ms: number) => ReturnType<typeof SatMath.getRae>,
    sensor: DetailedSensor,
    row: LookAngleData
  ): { peak: PassPeak_; earliestInMs: number; outMs: number | null } {
    let peak = { ms: startMs, el: row.el ?? -90, rng: row.rng, az: row.az };
    let earliestInMs = startMs;
    let outMs: number | null = null;

    for (let back = stepMs; back <= 30 * 60 * 1000; back += stepMs) {
      const ms = startMs - back;
      const aer = getAer(ms);

      if (!SatMath.checkIsInView(sensor, aer)) {
        outMs = ms;
        break;
      }
      earliestInMs = ms;
      if (aer.el !== null && aer.el > peak.el) {
        peak = { ms, el: aer.el, rng: aer.rng, az: aer.az };
      }
    }

    return { peak, earliestInMs, outMs };
  }

  private static replaceStalePeak_(looksArray: LookAngleData[], peak: PassPeak_, startMs: number): void {
    const first = looksArray[0];
    const isStalePeak =
      first && (first.type === TearrType.MAX_EL || first.type === TearrType.MAX_EL_AND_SET) && Math.abs(Date.parse(`${first.time.replace(' ', 'T')}Z`) - startMs) < 2000;

    if (isStalePeak && peak.ms !== startMs) {
      const truePeak: LookAngleData = {
        ...first,
        time: dateFormat(new Date(peak.ms), 'isoDateTime', true),
        el: peak.el as Degrees,
        rng: peak.rng as Kilometers,
        az: peak.az as Degrees,
        type: TearrType.MAX_EL,
        maskLimited: false,
      };

      if (first.type === TearrType.MAX_EL_AND_SET) {
        looksArray[0] = { ...first, type: TearrType.SET };
      } else {
        looksArray.shift();
      }
      looksArray.unshift(truePeak);
    }
  }

  private applyTruePassStart_(looksArray: LookAngleData[], row: LookAngleData, sat: Satellite, sensor: DetailedSensor, start: Date): void {
    const startMs = start.getTime();
    const stepMs = 5000;
    const getAer = (ms: number) => SatMath.getRae(new Date(ms), sat.satrec, sensor, true);
    const isIn = (ms: number): boolean => SatMath.checkIsInView(sensor, getAer(ms));
    const search = LookAnglesPlugin.searchPassBack_(startMs, stepMs, getAer, sensor, row);
    let { peak } = search;
    const { earliestInMs, outMs } = search;

    if (outMs !== null) {
      row.passRiseMs = refinePassEdgeMs(isIn, outMs, earliestInMs);
    }
    // The 5 s search-back grid sits on the simulation clock's phase; take the whole-second peak shared with the pass card and reports (#313)
    if (peak.ms !== startMs) {
      const refined = refinePeakMs((ms) => getAer(ms).el, peak.ms, stepMs, earliestInMs, startMs);

      if (refined) {
        const aer = getAer(refined.ms);

        peak = { ms: refined.ms, el: refined.el, rng: aer.rng, az: aer.az };
      }
    }
    // Only an object already past its peak has a stale "Max El" first row; a rising one keeps the forward-found peak
    LookAnglesPlugin.replaceStalePeak_(looksArray, peak, startMs);
  }

  /** Achievement signal: look angles computed for a sat from a sensor. Once per sat+sensor pair until either changes. */
  private emitActionUsed_(sat: Satellite, sensors: DetailedSensor[]): void {
    const sensorId = sensors[0]?.objName ?? sensors[0]?.name;

    if (!sensorId) {
      return;
    }
    const key = `${sat.id}|${sensorId}`;

    if (key === this.lastActionKey_) {
      return;
    }
    this.lastActionKey_ = key;
    this.scope_.reportAction({ satId: sat.id, sensorId });
  }

  /** Name the object and the sensor above the table, e.g. "ISS (ZARYA) from Maui". */
  private static setTitle_(sat: Satellite, sensor: DetailedSensor | undefined, sensorCount = 0): void {
    const titleEl = getEl('looks-title', true);

    if (!titleEl) {
      return;
    }
    let sensorName = sensor?.system ? `${sensor.system} (${sensor.name})` : sensor?.name;

    if (sensorName && sensorCount > 1) {
      sensorName += ` +${sensorCount - 1}`;
    }

    titleEl.textContent = sensorName ? l('table.title').replace('{object}', sat.name).replace('{sensor}', sensorName) : l('sections.results');
  }

  private populateSideMenuTable_(lookAngleData: LookAngleData[]) {
    const tbl = <HTMLTableElement>getEl('looks'); // Identify the table to update

    tbl.innerHTML = ''; // Clear the table from old object data
    const tr = tbl.insertRow();

    tr.classList.add('la-table-header');
    const tdT = tr.insertCell();

    // The times in this table are UTC; say so in the header.
    tdT.appendChild(document.createTextNode(l('table.timeUtc')));

    // Type column: Rise/Set/Max El in rise-set mode, "In View" for every sample otherwise
    const tdType: HTMLTableCellElement = tr.insertCell();

    tdType.appendChild(document.createTextNode(l('table.type')));
    tr.insertCell().appendChild(document.createTextNode(l('table.duration')));

    const tdE = tr.insertCell();

    tdE.appendChild(document.createTextNode(l('table.el')));
    const tdA = tr.insertCell();

    tdA.appendChild(document.createTextNode(l('table.az')));
    const tdR = tr.insertCell();

    tdR.appendChild(document.createTextNode(l('table.rng')));
    const tdV = tr.insertCell();

    tdV.appendChild(document.createTextNode(l('table.visible')));
    // Sunlit and (optical sensors only) optically-visible columns follow the geometric one
    const selectedSensors = getSensors().currentSensors ?? [];
    const showOptical = selectedSensors.some((sensor) => SensorMath.isOpticalSensor(sensor));

    tr.insertCell().appendChild(document.createTextNode(l('table.sunlit')));
    if (showOptical) {
      tr.insertCell().appendChild(document.createTextNode(l('table.optical')));
    }

    const durations = LookAnglesPlugin.passDurations_(lookAngleData);
    // With more than one sensor selected, each row names the sensor it was computed for
    const isMultiSensor = selectedSensors.length > 1 || new Set(lookAngleData.map((look) => look.objName)).size > 1;

    lookAngleData.forEach((entry, idx) => {
      LookAnglesPlugin.populateSideMenuRow_({
        tbl,
        tdT,
        entry,
        tdE,
        tdA,
        tdR,
        tdType,
        tdV,
        showOptical,
        durationSec: durations[idx],
        showSensor: isMultiSensor,
      });
    });

    const note = getEl('looks-optical-note', true);

    if (note) {
      note.textContent = showOptical ? l('msgs.opticalNote').replace('{limit}', String(SensorMath.SITE_DARK_SUN_EL_DEG)) : '';
      note.style.display = showOptical ? '' : 'none';
    }

    if (lookAngleData.length === 0) {
      const tr = tbl.insertRow();
      const td = tr.insertCell();
      const searchLength = (this.lengthOfLookAngles_ * 24).toFixed(1);

      td.colSpan = showOptical ? 9 : 8;
      td.appendChild(document.createTextNode(l('msgs.notVisible').replace('{hours}', searchLength)));
    }
  }

  private static populateSideMenuRow_({
    tbl,
    tdT,
    entry,
    tdType,
    tdV,
    showOptical,
    durationSec = null,
    showSensor = false,
  }: {
    tbl: HTMLTableElement;
    tdT: HTMLTableCellElement;
    entry: LookAngleData;
    tdE: HTMLTableCellElement;
    tdA: HTMLTableCellElement;
    tdR: HTMLTableCellElement;
    tdType: HTMLTableCellElement;
    tdV: HTMLTableCellElement;
    showOptical: boolean;
    durationSec?: number | null;
    showSensor?: boolean;
  }) {
    if (tbl.rows.length > 0) {
      const tr = tbl.insertRow();

      tr.setAttribute('class', 'link');

      tdT = tr.insertCell();
      /*
       * Every row, the "In view now" row included, shows the instant its el/az/range were sampled (#343). The
       * searched-back rise (passRiseMs) is only used for the Set row's time-in-view, never shown beside current values.
       */
      const shownTime = dateFormat(entry.time, 'isoDateTime', false);

      tdT.appendChild(document.createTextNode(shownTime));

      LookAnglesPlugin.bindRowClick_(tr, entry);

      if (tdType) {
        tdType = tr.insertCell();
        LookAnglesPlugin.fillTypeCell_(tdType, entry);
        if (showSensor && entry.objName) {
          const tag = document.createElement('span');

          tag.className = 'la-sensor-tag';
          tag.textContent = ` ${entry.objName}`;
          tdType.appendChild(tag);
        }
      }

      tr.insertCell().appendChild(document.createTextNode(durationSec === null ? '' : durationSec === 0 ? '<1 s' : `${durationSec} s`));

      LookAnglesPlugin.appendMeasureCells_(tr, entry);
      tdV = tr.insertCell();
      // Geometric only: every listed row is in the sensor's view (minEl may be below 0). Lighting is in the next columns.
      LookAnglesPlugin.appendVerdictCell_(tdV, true, l('msgs.yes'), l('msgs.no'));

      LookAnglesPlugin.appendLightingCells_(tr, entry, showOptical);
    }
  }

  private static appendMeasureCells_(tr: HTMLTableRowElement, entry: LookAngleData): void {
    tr.insertCell().appendChild(document.createTextNode(entry.el?.toFixed(1) ?? 'Unknown'));
    tr.insertCell().appendChild(document.createTextNode(entry.az?.toFixed(0) ?? 'Unknown'));
    tr.insertCell().appendChild(document.createTextNode(entry.rng?.toFixed(0) ?? 'Unknown'));
  }

  private static bindRowClick_(tr: HTMLTableRowElement, entry: LookAngleData): void {
    // Create click listener
    tr.addEventListener('click', () => {
      jumpToTime(new Date(`${dateFormat(entry.time, 'isoDateTime', false)}z`).getTime());
    });
  }

  private static fillTypeCell_(tdType: HTMLTableCellElement, entry: LookAngleData): void {
    tdType.appendChild(document.createTextNode(LookAnglesPlugin.tearrTypeToString_(entry.type, entry.inProgress)));
    if (entry.maskLimited) {
      tdType.appendChild(LookAnglesPlugin.createMaskMarker_());
    }
  }

  private static appendLightingCells_(tr: HTMLTableRowElement, entry: LookAngleData, showOptical: boolean): void {
    if (entry.sunlit === null || typeof entry.sunlit === 'undefined') {
      tr.insertCell().appendChild(document.createTextNode('-'));
    } else {
      LookAnglesPlugin.appendVerdictCell_(tr.insertCell(), entry.sunlit, l('msgs.yes'), l('msgs.eclipsed'));
    }
    if (showOptical && typeof entry.opticalVisible === 'undefined') {
      // A row from a non-optical sensor has no optical verdict
      tr.insertCell().appendChild(document.createTextNode('-'));
    } else if (showOptical) {
      LookAnglesPlugin.appendVerdictCell_(tr.insertCell(), entry.opticalVisible === true, l('msgs.yes'), l('msgs.no'));
    }
  }

  private static appendVerdictCell_(cell: HTMLTableCellElement, ok: boolean, yes: string, no: string): void {
    cell.appendChild(document.createTextNode(ok ? yes : no));
    cell.setAttribute('style', ok ? 'color: #2d7b31' : 'color: #c62828');
  }

  /** Small "mask" tag on a rise/set row whose edge was set by the horizon mask. */
  private static createMaskMarker_(): HTMLSpanElement {
    const marker = document.createElement('span');

    marker.className = 'la-mask-limited';
    marker.title = l('maskLimitedTitle');
    marker.textContent = l('maskLimited');

    return marker;
  }

  /**
   * Label for a row's pass type. Rows without a type come from the full (not rise/set only)
   * table, where every emitted sample is inside the sensor's field of view: label them "In View".
   */
  private static tearrTypeToString_(type?: TearrType, inProgress?: boolean): string {
    if (inProgress) {
      return l('msgs.inProgress');
    }
    if (typeof type === 'undefined') {
      return l('msgs.inView');
    }

    switch (type) {
      case TearrType.RISE:
        return l('msgs.rise');
      case TearrType.SET:
        return l('msgs.set');
      case TearrType.MAX_EL:
        return l('msgs.maxEl');
      case TearrType.UNKNOWN:
      default:
        return l('msgs.unknown');
    }
  }

  private settingsRisesetChange_(e: Event, isRiseSetChecked?: boolean): void {
    if (typeof e === 'undefined' || e === null) {
      throw new Error('e is undefined');
    }

    isRiseSetChecked ??= (<HTMLInputElement>getEl('settings-riseset')).checked;
    if (isRiseSetChecked) {
      this.isRiseSetOnly_ = true;
    } else {
      this.isRiseSetOnly_ = false;
    }
    this.refreshSideMenuData_();
  }
}
