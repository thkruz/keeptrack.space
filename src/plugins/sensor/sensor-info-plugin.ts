import {
  type ClickDragOptions,
  DetailedSensor,
  EventBus,
  EventBusEvent,
  getEl,
  hideEl,
  html,
  type IHelpConfig,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  SoundNames,
  showEl,
  ToastMsgType,
  t7e,
} from '@keeptrack/plugin-api';
import { SensorToMoonLine, SensorToSunLine } from '@keeptrack/plugin-api/rendering';
import sensorInfoPng from '@public/img/icons/sensor-info.png';
// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
import { SpaceObjectType } from 'ootk';
import './sensor-info.css';
import { getSensors, type LineOverlayState } from '@keeptrack/plugin-api';

const l = (key: string): string => t7e(`plugins.SensorInfoPlugin.labels.${key}` as Parameters<typeof t7e>[0]);
const b = (key: string): string => t7e(`plugins.SensorInfoPlugin.buttons.${key}` as Parameters<typeof t7e>[0]);

const SENSOR_INFO_IDS_ = [
  'sensor-latitude',
  'sensor-longitude',
  'sensor-minazimuth',
  'sensor-maxazimuth',
  'sensor-minelevation',
  'sensor-maxelevation',
  'sensor-minrange',
  'sensor-maxrange',
  'sensor-band',
  'sensor-beamwidth',
];

export class SensorInfoPlugin extends KeepTrackPlugin {
  readonly id = 'SensorInfoPlugin';
  dependencies_ = [];
  isRequireSensorSelected = true;

  bottomIconCallback: () => void = () => {
    this.getSensorInfo();
    this.checkIfLinesVisible_(keepTrackApi.getLineManager());
  };

  menuMode: MenuMode[] = [MenuMode.SENSORS, MenuMode.ALL];

  bottomIconImg = sensorInfoPng;
  isIconDisabledOnLoad = true;
  isIconDisabled = true;

  sideMenuElementName: string = 'sensor-info-menu';
  sideMenuElementHtml: string = html`
    <div id="sensor-info-menu" class="side-menu-parent start-hidden kt-ui-v13">
    <div id="sensor-content" class="side-menu">
        <div id="sensor-info-title" class="sensor-info-name">${l('sensorName')}</div>
        <section class="kt-section">
        <div class="kt-section-label">${l('details')}</div>
        <div class="sensor-info-row" style="margin-top: 0px;">
            <div class="sensor-info-key">${t7e('plugins.CustomSensorPlugin.sections.location')}</div>
            <div class="sensor-info-value" id="sensor-country">USA</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('sensorType')}</div>
            <div class="sensor-info-value" id="sensor-type">${l('unknown')}</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('latitude')}</div>
            <div class="sensor-info-value" id="sensor-latitude">0</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('longitude')}</div>
            <div class="sensor-info-value" id="sensor-longitude">0</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('minAzimuth')}</div>
            <div class="sensor-info-value" id="sensor-minazimuth">30 deg</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('maxAzimuth')}</div>
            <div class="sensor-info-value" id="sensor-maxazimuth">30 deg</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('minElevation')}</div>
            <div class="sensor-info-value" id="sensor-minelevation">60 deg</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('maxElevation')}</div>
            <div class="sensor-info-value" id="sensor-maxelevation">60 deg</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('minRange')}</div>
            <div class="sensor-info-value" id="sensor-minrange">1000 km</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('maxRange')}</div>
            <div class="sensor-info-value" id="sensor-maxrange">1000 km</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('band')}</div>
            <div class="sensor-info-value" id="sensor-band">UHF</div>
        </div>
        <div class="sensor-info-row">
            <div class="sensor-info-key">${l('beamWidth')}</div>
            <div class="sensor-info-value" id="sensor-beamwidth">10 deg</div>
        </div>
        <div class="sensor-info-row start-hidden" id="sensor-mask-row">
            <div class="sensor-info-key">${l('horizonMask')}</div>
            <div class="sensor-info-value" id="sensor-mask"></div>
        </div>
        <div class="sensor-info-row start-hidden" id="sensor-source-row">
            <div class="sensor-info-key">${l('source')}</div>
            <div class="sensor-info-value" id="sensor-source"></div>
        </div>
        </section>
        <section class="kt-section">
        <div class="kt-section-label">${l('visualizations')}</div>
        <button id="sensor-sun-btn" class="kt-action waves-effect waves-light" type="button">
            <span class="kt-action-label">${b('drawLineToSun')}</span>
        </button>
        <button id="sensor-moon-btn" class="kt-action waves-effect waves-light" type="button">
            <span class="kt-action-label">${b('drawLineToMoon')}</span>
        </button>
        </section>
    </div>
    </div>`;

  dragOptions: ClickDragOptions = {
    isDraggable: true,
  };

  private isSunLineVisible_ = false;
  private isMoonLineVisible_ = false;

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.SensorInfoPlugin.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.SensorInfoPlugin.help.overview'),
          image: {
            src: 'img/help/sensor/sensor-info-menu.png',
            alt: t7e('plugins.SensorInfoPlugin.help.imgAlt'),
            caption: t7e('plugins.SensorInfoPlugin.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.SensorInfoPlugin.help.fieldsHeading'),
          content: t7e('plugins.SensorInfoPlugin.help.fields'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.SensorInfoPlugin.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.SensorInfoPlugin.help.tip1'), t7e('plugins.SensorInfoPlugin.help.tip2'), t7e('plugins.SensorInfoPlugin.help.tip3')],
    };
  }

  addHtml(): void {
    super.addHtml();
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      this.addSensorToSunBtnListener_();
      this.addSensorToMoonBtnListener();
    });

    EventBus.getInstance().on(EventBusEvent.onLineAdded, (lineOverlay: LineOverlayState) => {
      // A sensor network adds hundreds of lines a second. Opening the menu checks the lines, so a closed one can wait
      if (!this.isMenuButtonActive || !this.isSunOrMoonLineChanged_(lineOverlay)) {
        return;
      }
      this.checkIfLinesVisible_(lineOverlay);
    });
  }

  /**
   * Update a `.kt-action` row's label without clobbering the CSS chevron
   * pseudo-element (setting the button's textContent would delete it).
   */
  private static setActionLabel_(buttonElement: HTMLElement | null, text: string) {
    const labelElement = buttonElement?.querySelector('.kt-action-label');

    if (labelElement) {
      labelElement.textContent = text;
    }
  }

  private isSunOrMoonLineChanged_(lineOverlay: LineOverlayState): boolean {
    return (
      lineOverlay.lines.some((line) => line instanceof SensorToSunLine) !== this.isSunLineVisible_ ||
      lineOverlay.lines.some((line) => line instanceof SensorToMoonLine) !== this.isMoonLineVisible_
    );
  }

  private checkIfLinesVisible_(lineOverlay: LineOverlayState) {
    this.isSunLineVisible_ = lineOverlay.lines.some((line) => {
      if (line instanceof SensorToSunLine) {
        return true;
      }

      return false;
    });

    const sunButtonElement = getEl('sensor-sun-btn');
    const moonButtonElement = getEl('sensor-moon-btn');

    if (sunButtonElement) {
      if (this.isSunLineVisible_) {
        SensorInfoPlugin.setActionLabel_(sunButtonElement, b('removeLineToSun'));
        this.isSunLineVisible_ = true;
      } else {
        SensorInfoPlugin.setActionLabel_(sunButtonElement, b('addLineToSun'));
        this.isSunLineVisible_ = false;
      }
    }

    this.isMoonLineVisible_ = lineOverlay.lines.some((line) => {
      if (line instanceof SensorToMoonLine) {
        return true;
      }

      return false;
    });

    if (moonButtonElement) {
      if (this.isMoonLineVisible_) {
        SensorInfoPlugin.setActionLabel_(moonButtonElement, b('removeLineToMoon'));
        this.isMoonLineVisible_ = true;
      } else {
        SensorInfoPlugin.setActionLabel_(moonButtonElement, b('addLineToMoon'));
        this.isMoonLineVisible_ = false;
      }
    }
  }

  private addSensorToMoonBtnListener() {
    getEl('sensor-moon-btn')?.addEventListener('click', () => {
      const sensorMoonBtnElement = getEl('sensor-moon-btn');

      if (!sensorMoonBtnElement) {
        return;
      }

      if (this.isMoonLineVisible_) {
        const lineManager = keepTrackApi.getLineManager();

        for (const line of lineManager.lines) {
          if (line instanceof SensorToMoonLine) {
            line.remove();

            SensorInfoPlugin.setActionLabel_(sensorMoonBtnElement, b('addLineToMoon'));
            this.isMoonLineVisible_ = false;
            keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);

            return;
          }
        }
      } else {
        // Prevent Multiple Sensors
        const sensors = getSensors().currentSensors;

        if (sensors.length !== 1) {
          keepTrackApi.getUiManager().toast(t7e('plugins.SensorInfoPlugin.errorMsgs.selectOnlyOneSensor' as Parameters<typeof t7e>[0]), ToastMsgType.caution);

          return;
        }

        keepTrackApi.getLineManager().createSensorToMoon(getSensors().currentSensors[0]);

        // Change Button Text
        SensorInfoPlugin.setActionLabel_(sensorMoonBtnElement, b('removeLineToMoon'));
        this.isMoonLineVisible_ = true;
        keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      }
    });
  }

  private addSensorToSunBtnListener_() {
    getEl('sensor-sun-btn')?.addEventListener('click', () => {
      const sensorSunBtnElement = getEl('sensor-sun-btn');

      if (!sensorSunBtnElement) {
        return;
      }

      if (this.isSunLineVisible_) {
        const lineManager = keepTrackApi.getLineManager();

        for (const line of lineManager.lines) {
          if (line instanceof SensorToSunLine) {
            line.remove();
            SensorInfoPlugin.setActionLabel_(sensorSunBtnElement, b('addLineToSun'));
            this.isSunLineVisible_ = false;
            keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);

            return;
          }
        }
      } else {
        // Prevent Multiple Sensors
        const sensors = getSensors().currentSensors;

        if (sensors.length !== 1) {
          keepTrackApi.getUiManager().toast(t7e('plugins.SensorInfoPlugin.errorMsgs.selectOnlyOneSensor' as Parameters<typeof t7e>[0]), ToastMsgType.caution);

          return;
        }

        keepTrackApi.getLineManager().createSensorToSun(getSensors().currentSensors[0]);

        // Change Button Text
        SensorInfoPlugin.setActionLabel_(sensorSunBtnElement, b('removeLineToSun'));
        this.isSunLineVisible_ = true;
        keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      }
    });
  }

  getSensorInfo() {
    if (!this.isHtmlAdded) {
      return;
    }

    const firstSensor = getSensors().currentSensors[0];

    if (!firstSensor) {
      return;
    }

    const els = SensorInfoPlugin.getInfoElements_();

    if (!els) {
      return;
    }

    SensorInfoPlugin.writeGeometry_(els, firstSensor);
    SensorInfoPlugin.writeBand_(els.sensorBandElement, els.beamwidthElement, firstSensor);

    SensorInfoPlugin.updateMaskRow_(firstSensor);
    SensorInfoPlugin.updateSourceRow_(firstSensor);
  }

  private static getInfoElements_() {
    const found = SENSOR_INFO_IDS_.map((id) => getEl(id));

    if (found.some((el) => !el)) {
      return null;
    }

    const [
      sensorLatitudeElement,
      sensorLongitudeElement,
      sensorMinAzimuthElement,
      sensorMaxAzimuthElement,
      sensorMinElevationElement,
      sensorMaxElevationElement,
      sensorMinRangeElement,
      sensorMaxRangeElement,
      sensorBandElement,
      beamwidthElement,
    ] = found as HTMLElement[];

    return {
      sensorLatitudeElement,
      sensorLongitudeElement,
      sensorMinAzimuthElement,
      sensorMaxAzimuthElement,
      sensorMinElevationElement,
      sensorMaxElevationElement,
      sensorMinRangeElement,
      sensorMaxRangeElement,
      sensorBandElement,
      beamwidthElement,
    };
  }

  private static writeGeometry_(els: NonNullable<ReturnType<typeof SensorInfoPlugin.getInfoElements_>>, firstSensor: DetailedSensor): void {
    els.sensorLatitudeElement.innerHTML = firstSensor.lat > 0 ? `${firstSensor.lat.toFixed(2)}° N` : `${Math.abs(firstSensor.lat).toFixed(2)}° S`;
    els.sensorLongitudeElement.innerHTML = firstSensor.lon > 0 ? `${firstSensor.lon.toFixed(2)}° E` : `${Math.abs(firstSensor.lon).toFixed(2)}° W`;
    els.sensorMinAzimuthElement.innerHTML = `${firstSensor.minAz.toFixed(1).toString()}°`;
    els.sensorMaxAzimuthElement.innerHTML = `${firstSensor.maxAz.toFixed(1).toString()}°`;
    els.sensorMinElevationElement.innerHTML = `${firstSensor.minEl.toFixed(1).toString()}°`;
    els.sensorMaxElevationElement.innerHTML = `${firstSensor.maxEl.toFixed(1).toString()}°`;
    els.sensorMinRangeElement.innerHTML = `${firstSensor.minRng.toFixed(1).toString()} km`;
    els.sensorMaxRangeElement.innerHTML = `${firstSensor.maxRng.toFixed(1).toString()} km`;
  }

  private static writeBand_(sensorBandElement: HTMLElement, beamwidthElement: HTMLElement, firstSensor: DetailedSensor): void {
    if (firstSensor.type === SpaceObjectType.OPTICAL || firstSensor.type === SpaceObjectType.OBSERVER) {
      hideEl(sensorBandElement.parentElement ?? '');
      hideEl(beamwidthElement.parentElement ?? '');
    } else {
      showEl(sensorBandElement.parentElement ?? '');
      sensorBandElement.textContent = firstSensor.freqBand ? firstSensor.freqBand : l('unknown');
      SensorInfoPlugin.writeBeamwidth_(beamwidthElement, firstSensor);
    }
  }

  private static writeBeamwidth_(beamwidthElement: HTMLElement, firstSensor: DetailedSensor): void {
    if (firstSensor instanceof DetailedSensor) {
      showEl(beamwidthElement.parentElement ?? '');
      beamwidthElement.innerHTML = firstSensor.beamwidth ? `${firstSensor.beamwidth.toFixed(1).toString()}°` : l('unknown');
    } else {
      hideEl(beamwidthElement.parentElement ?? '');
    }
  }

  /** "Horizon Mask: N points", shown only when the sensor carries a mask. */
  private static updateMaskRow_(sensor: DetailedSensor): void {
    const valueEl = getEl('sensor-mask', true);
    const count = typeof sensor.getMaskVertexCount === 'function' ? sensor.getMaskVertexCount() : 0;

    if (!valueEl) {
      return;
    }

    if (count > 0) {
      valueEl.textContent = t7e('plugins.SensorInfoPlugin.labels.horizonMaskPoints' as Parameters<typeof t7e>[0], { count });
      showEl('sensor-mask-row');
    } else {
      valueEl.textContent = '';
      hideEl('sensor-mask-row');
    }
  }

  /**
   * "Source: <link>, retrieved <date>" for cited station presets. Built with DOM nodes, not
   * innerHTML, and only for https links, so catalog text can never inject markup.
   */
  private static updateSourceRow_(sensor: DetailedSensor): void {
    const valueEl = getEl('sensor-source', true);

    if (!valueEl) {
      return;
    }
    valueEl.replaceChildren();

    if (!sensor.sourceUrl?.startsWith('https://')) {
      hideEl('sensor-source-row');

      return;
    }

    const link = document.createElement('a');

    link.href = sensor.sourceUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = new URL(sensor.sourceUrl).hostname;
    valueEl.appendChild(link);

    if (sensor.sourceRetrieved) {
      valueEl.appendChild(document.createTextNode(t7e('plugins.SensorInfoPlugin.labels.retrievedOn' as Parameters<typeof t7e>[0], { date: sensor.sourceRetrieved })));
    }
    showEl('sensor-source-row');
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SensorInfoPlugin: SensorInfoPlugin;
  }
}
