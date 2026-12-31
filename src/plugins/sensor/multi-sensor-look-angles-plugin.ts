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
  type SideMenuSettingsOptions,
  SoundNames,
  saveXlsx,
  selectSensor,
  setSelectedSensors,
  showLoading,
  t7e,
} from '@keeptrack/plugin-api';
import { SatMath, SensorMath, type TearrData } from '@keeptrack/plugin-api/analysis';
import { isCustomSensor, OemSatellite, sensorGroups, sensors } from '@keeptrack/plugin-api/catalog';
import tableRowsPng from '@public/img/icons/table-rows.png';
import { BaseObject, Degrees, Kilometers, MINUTES_PER_DAY, Satellite, SatelliteRecord, Seconds, TAU, TemeVec3 } from 'ootk';
import { compactUtcStamp, lookSpanSeconds, lookStartOffsetMs, roundOrNull, updateBurnNote } from './look-angles-plugin';
import './multi-sensor-look-angles.css';
import { getSensors, updateSensorUiStyling } from '@keeptrack/plugin-api';

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.MultiSensorLookAnglesPlugin.${key}` as Parameters<typeof t7e>[0]);

export class MultiSensorLookAnglesPlugin extends KeepTrackPlugin {
  readonly id = 'MultiSensorLookAnglesPlugin';
  private lastActionKey_ = '';
  dependencies_ = [];
  // combine sensorListSsn, sesnorListLeoLabs, and SensorListRus
  private readonly sensorList_: DetailedSensor[] = [];
  isRequireSatelliteSelected = true;
  isRequireSensorSelected = false;

  menuMode: MenuMode[] = [MenuMode.SENSORS, MenuMode.ALL];

  // Settings
  private readonly lengthOfLookAngles_ = 1; // Days
  private readonly angleCalculationInterval_ = 30 as Seconds;
  private readonly disabledSensors_: DetailedSensor[] = [];

  constructor() {
    super();
    this.sensorList_ = sensorGroups
      .map((group) => group.list)
      .flat()
      .map((sensor) => {
        if (sensors[sensor] instanceof DetailedSensor) {
          return sensors[sensor];
        }
        errorManagerInstance.debug(`Sensor ${sensor} not found in sensor catalog`);

        return null;
      })
      .filter((sensor) => sensor !== null);

    // remove duplicates in sensorList
    this.sensorList_ = this.sensorList_.filter((sensor, index, self) => index === self.findIndex((s) => s.objName === sensor.objName));

    // Default to only the MW sensors being enabled
    this.disabledSensors_ = this.sensorList_.filter((sensor) => !sensorGroups.find((group) => group.name === 'mw')?.list.includes(sensor.objName ?? ''));
  }

  bottomIconCallback: () => void = () => {
    const sat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

    if (!sat?.isSatellite()) {
      return;
    }
    this.refreshSideMenuData(sat as Satellite);
  };

  bottomIconImg = tableRowsPng;
  isIconDisabledOnLoad = true;
  isIconDisabled = true;

  dragOptions: ClickDragOptions = {
    isDraggable: true,
    minWidth: 500,
    maxWidth: 750,
  };

  sideMenuElementName: string = 'multi-sensor-look-angles-menu';
  sideMenuElementHtml: string = html`
    <section class="kt-section">
      <div class="kt-section-label">${l('sections.results')}</div>
      <table id="multi-sensor-look-angles-table" class="msla-table center-align"></table>
      <p id="multi-sensor-look-angles-burn-note" class="la-optical-note" style="display: none;"></p>
      <p id="multi-sensor-look-angles-optical-note" style="display: none;"></p>
    </section>`;
  sideMenuSecondaryHtml: string = html`
    <section class="kt-section">
      <div class="kt-section-label">${l('sections.sensors')}</div>
      <div id="multi-sensor-look-angles-sensor-list" class="msla-sensor-list"></div>
    </section>`;
  sideMenuSettingsWidth: number = 350;
  downloadIconSrc = fileExcelPng;
  /** Writes the export file; an instance field so tests can inject a spy without a module mock. */
  exportXlsx_: (rows: Record<string, unknown>[], fileName: string) => void = saveXlsx;
  /** Rows of the last multi-site run, for the export button. Owned by this plugin, cleared when the catalog reloads. */
  lastMultiSiteArray: TearrData[] = [];

  downloadIconCb = () => {
    const lastArray = this.lastMultiSiteArray;

    if (lastArray.length === 0) {
      keepTrackApi.getSoundManager()?.play(SoundNames.ERROR);

      return;
    }

    keepTrackApi.getSoundManager()?.play(SoundNames.EXPORT);
    const sccNum6 = (FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT) as Satellite | undefined)?.sccNum6 ?? '000000';
    const { rows, fileName } = MultiSensorLookAnglesPlugin.buildExport_(lastArray, sccNum6);

    this.exportXlsx_(rows, fileName);
  };

  /**
   * Export rows and file name. Numbers stay numbers (not toFixed strings) so the XLSX writes
   * number cells, and the first row's UTC time is in the name so exports do not overwrite each other.
   */
  private static buildExport_(looks: TearrData[], sccNum6: string): { rows: Record<string, unknown>[]; fileName: string } {
    const rows = looks.map((look) => ({
      time: look.time,
      sensor: look.objName,
      az: roundOrNull(look.az, 2),
      el: roundOrNull(look.el, 2),
      rng: roundOrNull(look.rng, 2),
      // Constant by design: only in-view rows are pushed, so this is always true; kept as a label for the export.
      aboveHorizon: look.visible,
      sunlit: look.sunlit ?? '',
      opticalVisible: look.opticalVisible ?? '',
    }));
    const stamp = compactUtcStamp(looks[0]?.time);

    return { rows, fileName: `multisite-${sccNum6}${stamp ? `-${stamp}` : ''}-look-angles` };
  }
  sideMenuSecondaryOptions: SideMenuSettingsOptions = {
    width: 300,
    leftOffset: null,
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
            src: 'img/help/multi-sensor-look-angles/multi-sensor-look-angles-menu.png',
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
      // Opt this menu (and its sensor-toggle secondary menu) into the v13+ card UI.
      getEl('multi-sensor-look-angles-menu')?.classList.add('kt-ui-v13');
      getEl('multi-sensor-look-angles-menu-secondary')?.classList.add('kt-ui-v13');
    });

    EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject) => {
      this.checkIfCanBeEnabled_(obj);
    });
  }

  private checkIfCanBeEnabled_(obj: BaseObject) {
    if (obj?.isSatellite() && getSensors().isSensorSelected()) {
      this.setBottomIconToEnabled();
      if (this.isMenuButtonActive && obj) {
        this.refreshSideMenuData(obj as Satellite);
      }
    } else {
      if (this.isMenuButtonActive) {
        this.closeSideMenu();
      }
      this.setBottomIconToDisabled();
    }
  }

  addJs(): void {
    super.addJs();
    // The rows hold satellite ids from the previous catalog; after a swap they may point at other objects.
    EventBus.getInstance().on(EventBusEvent.catalogReloaded, () => {
      this.lastMultiSiteArray = [];
    });
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, () => {
      const sat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

      if (!sat?.isSatellite()) {
        return;
      }
      this.refreshSideMenuData(sat as Satellite);
    });
  }

  /**
   * Catalog sensors plus any custom sites the user has active (primary or secondary).
   * Custom sites are on by default (they were added deliberately) and de-duplicated by objName.
   */
  private getSelectableSensors_(): DetailedSensor[] {
    const sensorManager = getSensors();
    const active = [...(sensorManager.currentSensors ?? []), ...(sensorManager.secondarySensors ?? [])];
    const custom = active.filter((s) => isCustomSensor(s) && s.objName);
    const list = [...this.sensorList_];

    for (const sensor of custom) {
      if (!list.some((s) => s.objName === sensor.objName)) {
        list.push(sensor);
      }
    }

    return list;
  }

  private refreshSideMenuData(sat: Satellite) {
    if (this.isMenuButtonActive) {
      if (sat) {
        showLoading(() => {
          this.rebuildSensorList_(sat);
        });
      }
    }
  }

  private rebuildSensorList_(sat: Satellite): void {
    // TODO: This should be a class property that persists between refreshes
    const sensorListDom = getEl('multi-sensor-look-angles-sensor-list');

    if (!sensorListDom) {
      errorManagerInstance.warn(l('msgs.sensorListMissing'));

      return;
    }

    sensorListDom.innerHTML = '';

    const allSensors: DetailedSensor[] = [];

    for (const sensor of this.getSelectableSensors_()) {
      if (!sensor.objName) {
        continue;
      }

      const sensorButton = document.createElement('button');

      sensorButton.type = 'button';
      sensorButton.classList.add('msla-sensor-toggle', 'waves-effect');
      sensorButton.classList.add(this.disabledSensors_.includes(sensor) ? 'is-off' : 'is-on');

      allSensors.push(sensor);

      sensorButton.innerText = sensor.uiName ?? sensor.shortName ?? sensor.objName;
      sensorButton.addEventListener('click', () => {
        this.toggleSensorButton_(sensorButton, sensor);

        this.getlookanglesMultiSite_(
          sat,
          allSensors.filter((s) => !this.disabledSensors_.includes(s))
        );
      });
      sensorListDom.appendChild(sensorButton);
      sensorListDom.appendChild(document.createTextNode(' '));
    }

    this.getlookanglesMultiSite_(
      sat,
      allSensors.filter((s) => !this.disabledSensors_.includes(s))
    );
  }

  private toggleSensorButton_(sensorButton: HTMLButtonElement, sensor: DetailedSensor): void {
    if (sensorButton.classList.contains('is-off')) {
      sensorButton.classList.remove('is-off');
      sensorButton.classList.add('is-on');
      this.disabledSensors_.splice(this.disabledSensors_.indexOf(sensor), 1);
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    } else {
      sensorButton.classList.add('is-off');
      sensorButton.classList.remove('is-on');
      this.disabledSensors_.push(sensor);
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
    }
  }

  private static estimateOrbit_(sat: Satellite, satrec: Satellite['satrec'] | null): { orbitalPeriod: number; isHighOrbit: boolean } {
    if (satrec) {
      return { orbitalPeriod: MINUTES_PER_DAY / ((satrec.no * MINUTES_PER_DAY) / TAU), isHighOrbit: sat.semiMajorAxis > 30000 };
    }

    // Estimate from current position magnitude
    const pos = (sat as unknown as OemSatellite).position;
    const r = Math.sqrt(pos.x * pos.x + pos.y * pos.y + pos.z * pos.z);

    return { orbitalPeriod: (TAU * Math.sqrt((r * r * r) / 398600.4418)) / 60, isHighOrbit: r > 30000 }; // minutes
  }

  /** One OEM sample: null outside the ephemeris range, an empty-time pass when not in view. */
  private static sampleOem_(oemSat: OemSatellite, now: Date, sensor: DetailedSensor): TearrData | null {
    const rae = oemSat.getRae(now, sensor);

    if (!rae) {
      return null;
    }
    if (SatMath.checkIsInView(sensor, rae)) {
      return {
        time: now.toISOString(),
        el: rae.el,
        az: rae.az,
        rng: rae.rng,
        objName: sensor.objName ?? '',
      };
    }

    return {
      time: '',
      el: <Degrees>0,
      az: <Degrees>0,
      rng: <Kilometers>0,
      objName: '',
    };
  }

  private static annotatePass_(multiSitePass: TearrData, sat: Satellite, isOemSat: boolean, now: Date, sensor: DetailedSensor): void {
    // Geometric state: the pass is above the horizon / in the sensor's field of view
    multiSitePass.visible = true;

    // Lighting uses the satellite position propagated to this row's time, not the cached current one
    const satPos = isOemSat ? (sat as unknown as OemSatellite).eci(now)?.position : SatMath.getEci(sat, now).position;
    const lighting = SensorMath.getLightingState(satPos as TemeVec3 | undefined, sensor, now);

    multiSitePass.sunlit = lighting.sunlit;
    if (SensorMath.isOpticalSensor(sensor)) {
      multiSitePass.opticalVisible = SensorMath.getOpticalVerdict(true, lighting);
    }
  }

  /** Skip if satellite is above the max range of the sensor (not applicable for OEM satellites without perigee). */
  private static isBeyondSensorRange_(sat: Satellite, sensor: DetailedSensor, isOemSat: boolean): boolean {
    return !isOemSat && sensor.maxRng < sat.perigee && (!sensor.maxRng2 || sensor.maxRng2 < sat.perigee);
  }

  private scanSensor_(
    sat: Satellite,
    sensor: DetailedSensor,
    {
      isOemSat,
      satrec,
      maxSeconds,
      orbitalPeriod,
      isHighOrbit,
    }: { isOemSat: boolean; satrec: Satellite['satrec'] | null; maxSeconds: number; orbitalPeriod: number; isHighOrbit: boolean },
    multiSiteArray: TearrData[]
  ): void {
    const timeManagerInstance = keepTrackApi.getTimeManager();

    updateSensorUiStyling([sensor]);
    const startOffsetMs = lookStartOffsetMs(sat, timeManagerInstance);
    const search = SensorMath.planPassSearch(satrec, sensor, this.angleCalculationInterval_);
    let offset = 0;
    let isInListedPass = false;

    for (let i = 0; i < maxSeconds; i += search.step) {
      offset = startOffsetMs + i * 1000; // Offset in seconds (msec * 1000)
      const now = timeManagerInstance.getOffsetTimeObj(offset);

      const multiSitePass = isOemSat
        ? MultiSensorLookAnglesPlugin.sampleOem_(sat as unknown as OemSatellite, now, sensor)
        : MultiSensorLookAnglesPlugin.propagateMultiSite_(now, satrec!, sensor);

      if (!multiSitePass) {
        continue; // outside ephemeris range
      }

      if (search.isFan) {
        // One overflight can cross a thin fan, or a second fan of the same radar, again minutes later
        if (multiSitePass.time === '') {
          i += search.skipAfter(isOemSat ? ((sat as unknown as OemSatellite).getRae(now, sensor) ?? {}) : SatMath.getRae(now, satrec!, sensor));
          isInListedPass = false;
        } else if (!isInListedPass) {
          MultiSensorLookAnglesPlugin.annotatePass_(multiSitePass, sat, isOemSat, now, sensor);
          multiSiteArray.push(multiSitePass);
          isInListedPass = true;
        }
      } else if (multiSitePass.time !== '') {
        MultiSensorLookAnglesPlugin.annotatePass_(multiSitePass, sat, isOemSat, now, sensor);
        multiSiteArray.push(multiSitePass);

        // Jump ahead to avoid redundant calculations within the same pass
        if (isHighOrbit) {
          i += orbitalPeriod * 60 * 0.1;
        } else {
          i += orbitalPeriod * 60 * 0.75;
        }
      }
    }
  }

  private getlookanglesMultiSite_(sat: Satellite, sensors?: DetailedSensor[]): void {
    const timeManagerInstance = keepTrackApi.getTimeManager();
    const sensorManagerInstance = getSensors();

    if (!sensors) {
      sensors = this.getSelectableSensors_();
    }

    const isResetToDefault = !sensorManagerInstance.isSensorSelected();

    // Save Current Sensor as a new array
    const tempSensor = [...sensorManagerInstance.currentSensors];

    const isOemSat = sat instanceof OemSatellite;
    const satrec = isOemSat ? null : sat.satrec;

    if (!isOemSat && !satrec) {
      errorManagerInstance.warn(l('msgs.satrecNotFound'));

      return;
    }

    // Estimate orbital period for skip-ahead optimization
    const { orbitalPeriod, isHighOrbit } = MultiSensorLookAnglesPlugin.estimateOrbit_(sat, satrec);

    // Cap loop to OEM ephemeris end time so we don't propagate beyond available data
    const maxSeconds = lookSpanSeconds(sat, isOemSat, timeManagerInstance, this.lengthOfLookAngles_);

    const multiSiteArray = <TearrData[]>[];

    for (const sensor of sensors) {
      if (MultiSensorLookAnglesPlugin.isBeyondSensorRange_(sat, sensor, isOemSat)) {
        continue;
      }

      this.scanSensor_(sat, sensor, { isOemSat, satrec, maxSeconds, orbitalPeriod, isHighOrbit }, multiSiteArray);
    }

    multiSiteArray.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
    this.lastMultiSiteArray = multiSiteArray;

    // eslint-disable-next-line no-unused-expressions
    if (isResetToDefault) {
      setSelectedSensors(null);
    } else {
      setSelectedSensors(tempSensor);
    }

    this.populateMultiSiteTable_(multiSiteArray, sensors);
    updateBurnNote('multi-sensor-look-angles-burn-note', sat);

    this.emitMultiSiteUsed_(sat, sensors);
  }

  private emitMultiSiteUsed_(sat: Satellite, sensors: DetailedSensor[]): void {
    // Achievement signal: multi-site look angles computed. Once per sat + sensor set.
    const key = `${sat.id}|${sensors.map((s) => s.objName).join(',')}`;

    if (key !== this.lastActionKey_) {
      this.lastActionKey_ = key;
      this.scope_.reportAction({ satId: sat.id });
    }
  }

  private static propagateMultiSite_(now: Date, satrec: SatelliteRecord, sensor: DetailedSensor): TearrData {
    // Setup Realtime and Offset Time
    const aer = SatMath.getRae(now, satrec, sensor);

    if (aer.az === null || aer.el === null || aer.rng === null) {
      return {
        time: '',
        el: <Degrees>0,
        az: <Degrees>0,
        rng: <Kilometers>0,
        objName: '',
      };
    }

    if (SatMath.checkIsInView(sensor, aer as TearrData)) {
      return {
        time: now.toISOString(),
        el: aer.el ?? <Degrees>0,
        az: aer.az ?? <Degrees>0,
        rng: aer.rng ?? <Kilometers>0,
        objName: sensor.objName ?? '',
      };
    }

    return {
      time: '',
      el: <Degrees>0,
      az: <Degrees>0,
      rng: <Kilometers>0,
      objName: '',
    };
  }

  private populateMultiSiteTable_(multiSiteArray: TearrData[], sensors: DetailedSensor[]) {
    const sensorMap = new Map(sensors.map((s) => [s.objName, s]));

    const tbl = <HTMLTableElement>getEl('multi-sensor-look-angles-table'); // Identify the table to update

    tbl.innerHTML = ''; // Clear the table from old object data
    // Sunlit for every row; the optical verdict only when an optical or observer sensor is among the sites
    const showOptical = sensors.some((s) => SensorMath.isOpticalSensor(s));

    MultiSensorLookAnglesPlugin.addHeaderRow_(tbl, showOptical);
    MultiSensorLookAnglesPlugin.updateOpticalNote_(showOptical);

    for (const entry of multiSiteArray) {
      const sensor = entry.objName ? sensorMap.get(entry.objName) : null;

      if (!sensor) {
        continue;
      }
      const tr = MultiSensorLookAnglesPlugin.addPassRow_(tbl, entry, sensor, showOptical);

      tr.addEventListener('click', () => {
        jumpToTime(new Date(entry.time).getTime());
        selectSensor(sensor, sensor.sensorId);
      });
    }

    if (multiSiteArray.length === 0) {
      const tr = tbl.insertRow();
      const td = tr.insertCell();
      const searchLength = (this.lengthOfLookAngles_ * 24).toFixed(1);

      td.colSpan = showOptical ? 8 : 7;
      td.appendChild(document.createTextNode(l('msgs.notVisible').replace('{hours}', searchLength)));
    }
  }

  private static addHeaderRow_(tbl: HTMLTableElement, showOptical: boolean): void {
    const tr = tbl.insertRow();

    tr.classList.add('msla-table-header');
    for (const key of ['table.time', 'table.el', 'table.az', 'table.rng', 'table.sensor', 'table.visible', 'table.sunlit']) {
      tr.insertCell().appendChild(document.createTextNode(key === 'table.time' ? l(key) + ' (UTC)' : l(key)));
    }
    if (showOptical) {
      tr.insertCell().appendChild(document.createTextNode(l('table.optical')));
    }
  }

  private static updateOpticalNote_(showOptical: boolean): void {
    const note = getEl('multi-sensor-look-angles-optical-note', true);

    if (note) {
      note.textContent = showOptical ? l('msgs.opticalNote').replace('{limit}', String(SensorMath.SITE_DARK_SUN_EL_DEG)) : '';
      note.style.display = showOptical ? '' : 'none';
    }
  }

  private static addPassRow_(tbl: HTMLTableElement, entry: TearrData, sensor: DetailedSensor, showOptical: boolean): HTMLTableRowElement {
    const tr = tbl.insertRow();

    tr.setAttribute('class', 'link');
    tr.insertCell().appendChild(document.createTextNode(dateFormat(entry.time, 'isoDateTime', true)));
    MultiSensorLookAnglesPlugin.appendMeasureCells_(tr, entry);
    tr.insertCell().appendChild(document.createTextNode(sensor.uiName ?? sensor.shortName ?? sensor.objName ?? ''));
    MultiSensorLookAnglesPlugin.appendVerdictCell_(tr.insertCell(), entry.visible === true, l('msgs.yes'), l('msgs.no'));
    MultiSensorLookAnglesPlugin.appendLightingCells_(tr, entry, showOptical);

    return tr;
  }

  private static appendMeasureCells_(tr: HTMLTableRowElement, entry: TearrData): void {
    tr.insertCell().appendChild(document.createTextNode(entry.el?.toFixed(1) ?? l('msgs.na')));
    tr.insertCell().appendChild(document.createTextNode(entry.az?.toFixed(0) ?? l('msgs.na')));
    tr.insertCell().appendChild(document.createTextNode(entry.rng?.toFixed(0) ?? l('msgs.na')));
  }

  private static appendLightingCells_(tr: HTMLTableRowElement, entry: TearrData, showOptical: boolean): void {
    if (typeof entry.sunlit !== 'boolean') {
      tr.insertCell().appendChild(document.createTextNode('-'));
    } else {
      MultiSensorLookAnglesPlugin.appendVerdictCell_(tr.insertCell(), entry.sunlit, l('msgs.yes'), l('msgs.eclipsed'));
    }
    if (showOptical) {
      if (typeof entry.opticalVisible === 'boolean') {
        MultiSensorLookAnglesPlugin.appendVerdictCell_(tr.insertCell(), entry.opticalVisible, l('msgs.yes'), l('msgs.no'));
      } else {
        tr.insertCell().appendChild(document.createTextNode('-'));
      }
    }
  }

  private static appendVerdictCell_(cell: HTMLTableCellElement, ok: boolean, yes: string, no: string): void {
    cell.appendChild(document.createTextNode(ok ? yes : no));
    cell.setAttribute('style', ok ? 'color: #2d7b31' : 'color: #c62828');
  }
}
