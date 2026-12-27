import { country2flagIcon } from '@app/app/data/catalogs/countries';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { CONFIDENCE_BAND_CSS_COLOR, confidenceBand, getConfidence } from '@app/engine/data/orbit-confidence';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { DotStatus } from '@app/engine/rendering/dots-shaders-base';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { BaseObject, KM_PER_AU, LandObject, Satellite, SpaceObjectType, Star, spaceObjType2Str } from '@ootk/src/main';
import i18next from 'i18next';
import { MissileObject } from '../../engine/objects/MissileObject';
import { Planet as PlanetDot } from '../../engine/objects/planet';
import { errorManagerInstance } from '../../engine/utils/errorManager';
import { getEl } from '../../engine/utils/get-el';
import { LaunchSite } from '../data/catalog-manager/LaunchFacility';
import { isSyntheticVimpel } from '../data/synthetic-vimpel';
import { OemSatellite } from '../objects/oem-satellite';
import { SensorMath } from '../sensors/sensor-math';
import { StringExtractor } from './string-extractor';

const PLANETARY_TYPES_: ReadonlySet<SpaceObjectType> = new Set([
  SpaceObjectType.TERRESTRIAL_PLANET,
  SpaceObjectType.GAS_GIANT,
  SpaceObjectType.ICE_GIANT,
  SpaceObjectType.DWARF_PLANET,
  SpaceObjectType.ASTEROID,
  SpaceObjectType.MOON,
]);

/**
 * The fixed element tree inside the three hover box lines. Built once and then only updated through
 * `nodeValue` and `style.display`, because every DOM node insertion makes the browser re-run the
 * `:has()` invalidation walk over the whole document (about 2.5 ms per hover hit on a full page).
 */
interface HoverParts {
  n1: HTMLElement;
  n2: HTMLElement;
  n3: HTMLElement;
  /** Line 1: flag icon, name, extra (confidence score or missile description). */
  flag1: HTMLSpanElement;
  sep1a: Text;
  name: Text;
  sep1b: Text;
  extraSpan: HTMLSpanElement;
  extra: Text;
  /** Line 2: text, optional line break, range text. */
  text2: Text;
  br2: HTMLBRElement;
  range2: Text;
  /** Line 3: text, flag row, ECI state vectors. */
  text3: Text;
  flagRow3: HTMLSpanElement;
  flag3: HTMLSpanElement;
  flagSep3: Text;
  country3: Text;
  eciDiv: HTMLDivElement;
  eciTexts: Text[];
}

export class HoverManager {
  private parts_: HoverParts | null = null;
  /** The id of the object currently being hovered */
  private currentHoverId = -1;
  /** This is used to track how many orbit buffers have been updated this draw cycle */
  private satHoverBoxDOM: HTMLDivElement;
  private satHoverBoxNode1: HTMLDivElement;
  private satHoverBoxNode2: HTMLDivElement;
  private satHoverBoxNode3: HTMLDivElement;
  hoveringSat = -1;
  lasthoveringSat = -1;

  getHoverId() {
    return this.currentHoverId;
  }

  /** Drop the hover card and forget the hovered object (pointer left the canvas, or the selection changed). */
  clearHover(): void {
    // Reset the cached id, hover orbit and highlighted dot together, or a re-entry over the same object is skipped
    if (this.currentHoverId !== -1) {
      if (settingsManager.enableHoverOrbits) {
        this.updateHover_(-1);
      } else {
        this.currentHoverId = -1;
      }
    }
    const box = getEl('sat-hoverbox');

    if (box) {
      box.style.display = 'none';
    }
    const { mouse } = ServiceLocator.getInputManager();

    if (mouse) {
      mouse.mouseSat = -1;
    }
  }

  /**
   * NOTE: Reusing these cached value causes the hover menu to get stuck on or off
   * when the user clicks on a satellite. You need to getElementById every time.
   */
  private refreshNodes_(): void {
    this.satHoverBoxNode1 = <HTMLDivElement>(<unknown>getEl('sat-hoverbox1'));
    this.satHoverBoxNode2 = <HTMLDivElement>(<unknown>getEl('sat-hoverbox2'));
    this.satHoverBoxNode3 = <HTMLDivElement>(<unknown>getEl('sat-hoverbox3'));
    this.satHoverBoxDOM = <HTMLDivElement>(<unknown>getEl('sat-hoverbox'));
  }

  init() {
    this.refreshNodes_();

    EventBus.getInstance().on(EventBusEvent.selectSatData, () => this.clearHover());
    EventBus.getInstance().on(EventBusEvent.highPerformanceRender, () => {
      // Only update hover if we are not on mobile
      if (!settingsManager.isMobileModeEnabled) {
        this.setHoverId(ServiceLocator.getInputManager().mouse.mouseSat, ServiceLocator.getMainCamera().state.mouseX, ServiceLocator.getMainCamera().state.mouseY);
      }
    });
  }

  /**
   * Update orbits and overlays for the satellite being hovered over
   */
  setHoverId(id: number, mouseX?: number, mouseY?: number) {
    // If this isn't a thing or the context menu is open then don't do anything
    if (id === this.currentHoverId || ServiceLocator.getInputManager().isRmbMenuOpen) {
      return;
    }

    if (settingsManager.enableHoverOrbits) {
      this.updateHover_(id);
    }
    if (settingsManager.enableHoverOverlay) {
      if (this.satHoverBoxNode2) {
        HoverManager.setDisplay_(this.satHoverBoxNode2, 'block');
      }
      if (this.satHoverBoxNode3) {
        HoverManager.setDisplay_(this.satHoverBoxNode3, 'block');
      }
      this.showHoverDetails_(id, mouseX, mouseY);
    }
  }

  private static setText_(node: Text, value: string): void {
    if (node.nodeValue !== value) {
      node.nodeValue = value;
    }
  }

  private static setDisplay_(el: HTMLElement, value: string): void {
    if (el.style.display !== value) {
      el.style.display = value;
    }
  }

  private static setColor_(el: HTMLElement, value: string): void {
    if (el.style.color !== value) {
      el.style.color = value;
    }
  }

  private static setFlagClass_(el: HTMLElement, countryClass: string): void {
    const value = `fi ${countryClass}`;

    if (el.className !== value) {
      el.className = value;
    }
  }

  private static buildText_(parent: Node, value = ''): Text {
    const text = document.createTextNode(value);

    parent.appendChild(text);

    return text;
  }

  private static buildSpan_(parent: Node): HTMLSpanElement {
    const span = document.createElement('span');

    parent.appendChild(span);

    return span;
  }

  /** Builds the ECI position and velocity block (hidden until the ECI line is shown). */
  private static buildEci_(parent: HTMLElement): { eciDiv: HTMLDivElement; eciTexts: Text[] } {
    const eciDiv = document.createElement('div');
    const eciTexts: Text[] = [];

    eciDiv.style.display = 'none';
    eciDiv.style.gap = '32px';
    for (let column = 0; column < 2; column++) {
      const columnDiv = document.createElement('div');
      const strong = document.createElement('strong');
      const list = document.createElement('ul');

      list.style.margin = '0';
      list.style.paddingLeft = '16px';
      eciTexts.push(HoverManager.buildText_(strong));
      columnDiv.append(strong, list);
      for (let row = 0; row < 3; row++) {
        const item = document.createElement('li');

        eciTexts.push(HoverManager.buildText_(item));
        list.appendChild(item);
      }
      eciDiv.appendChild(columnDiv);
    }
    parent.appendChild(eciDiv);

    return { eciDiv, eciTexts };
  }

  /**
   * Returns the fixed element tree for the three hover lines, building it the first time (or when
   * the lines were replaced, e.g. by a re-created hover box). Every later update only changes
   * `nodeValue` or `style`, so the document gets no node insertions while hovering.
   */
  private ensureParts_(): HoverParts {
    const { satHoverBoxNode1: n1, satHoverBoxNode2: n2, satHoverBoxNode3: n3 } = this;
    const existing = this.parts_;

    if (
      existing &&
      existing.n1 === n1 &&
      existing.n2 === n2 &&
      existing.n3 === n3 &&
      n1.firstChild === existing.flag1 &&
      n2.firstChild === existing.text2 &&
      n3.firstChild === existing.text3
    ) {
      return existing;
    }

    n1.replaceChildren();
    n2.replaceChildren();
    n3.replaceChildren();

    const flag1 = HoverManager.buildSpan_(n1);

    flag1.id = 'hoverbox-fi';
    const sep1a = HoverManager.buildText_(n1);
    const name = HoverManager.buildText_(HoverManager.buildSpan_(n1));
    const sep1b = HoverManager.buildText_(n1);
    const extraSpan = HoverManager.buildSpan_(n1);
    const extra = HoverManager.buildText_(extraSpan);

    const text2 = HoverManager.buildText_(n2);
    const br2 = document.createElement('br');

    br2.style.display = 'none';
    n2.appendChild(br2);
    const range2 = HoverManager.buildText_(n2);

    const text3 = HoverManager.buildText_(n3);
    const flagRow3 = HoverManager.buildSpan_(n3);

    flagRow3.style.display = 'none';
    const flag3 = HoverManager.buildSpan_(flagRow3);

    flag3.dataset.hoverboxFlag = '';
    const flagSep3 = HoverManager.buildText_(flagRow3);
    const country3 = HoverManager.buildText_(HoverManager.buildSpan_(flagRow3));
    const { eciDiv, eciTexts } = HoverManager.buildEci_(n3);

    this.parts_ = { n1, n2, n3, flag1, sep1a, name, sep1b, extraSpan, extra, text2, br2, range2, text3, flagRow3, flag3, flagSep3, country3, eciDiv, eciTexts };

    return this.parts_;
  }

  /** Line 1 as a single plain string. */
  private setLine1Plain_(name: string): void {
    const parts = this.ensureParts_();

    HoverManager.setDisplay_(parts.flag1, 'none');
    HoverManager.setText_(parts.sep1a, '');
    HoverManager.setText_(parts.name, name);
    HoverManager.setText_(parts.sep1b, '');
    HoverManager.setText_(parts.extra, '');
  }

  /** Line 1 as a name plus a second span, with an optional flag icon in front and a colour for the second span. */
  private setLine1Pair_(name: string, extra: string, options: { flagClass?: string; color?: string; spaced: boolean }): void {
    const parts = this.ensureParts_();
    const { flagClass, color, spaced } = options;

    if (typeof flagClass === 'string') {
      HoverManager.setFlagClass_(parts.flag1, flagClass);
      HoverManager.setDisplay_(parts.flag1, '');
    } else {
      HoverManager.setDisplay_(parts.flag1, 'none');
    }
    HoverManager.setText_(parts.sep1a, spaced ? ' ' : '');
    HoverManager.setText_(parts.name, name);
    HoverManager.setText_(parts.sep1b, spaced ? ' ' : '');
    HoverManager.setText_(parts.extra, extra);
    HoverManager.setColor_(parts.extraSpan, color ?? '');
  }

  /** Line 2 as one string, with an optional second string after a line break (no break when either is empty). */
  private setLine2_(text: string, range = ''): void {
    const parts = this.ensureParts_();

    HoverManager.setText_(parts.text2, text);
    HoverManager.setDisplay_(parts.br2, text && range ? '' : 'none');
    HoverManager.setText_(parts.range2, range);
  }

  /** Empties the flag row and the ECI block so only the plain text of line 3 is left. */
  private clearLine3Extras_(parts: HoverParts): void {
    HoverManager.setDisplay_(parts.flagRow3, 'none');
    HoverManager.setText_(parts.flagSep3, '');
    HoverManager.setText_(parts.country3, '');
    HoverManager.setDisplay_(parts.eciDiv, 'none');
    for (const text of parts.eciTexts) {
      HoverManager.setText_(text, '');
    }
  }

  /** Line 3 as one string. */
  private setLine3Text_(text: string): void {
    const parts = this.ensureParts_();

    this.clearLine3Extras_(parts);
    HoverManager.setText_(parts.text3, text);
  }

  /** Line 3 as a flag icon followed by a country name. */
  private setLine3Flag_(country: string, flagClass: string): void {
    const parts = this.ensureParts_();

    HoverManager.setText_(parts.text3, '');
    HoverManager.setDisplay_(parts.eciDiv, 'none');
    for (const text of parts.eciTexts) {
      HoverManager.setText_(text, '');
    }
    HoverManager.setFlagClass_(parts.flag3, flagClass);
    HoverManager.setText_(parts.flagSep3, ' ');
    HoverManager.setText_(parts.country3, country);
    HoverManager.setDisplay_(parts.flagRow3, '');
  }

  /** Line 3 hidden: no text and no display. */
  private hideLine3_(): void {
    this.setLine3Text_('');
    HoverManager.setDisplay_(this.satHoverBoxNode3, 'none');
  }

  /** Line 2 hidden: no text and no display. */
  private hideLine2_(): void {
    this.setLine2_('');
    HoverManager.setDisplay_(this.satHoverBoxNode2, 'none');
  }

  /** The text of a SensorMath range string without its leading line break tag. */
  private static rangeText_(distanceString: string): string {
    return distanceString.startsWith('<br />') ? distanceString.slice('<br />'.length) : distanceString;
  }

  private controlFacility_(obj: LandObject | LaunchSite) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    this.setLine1Plain_(obj.name);
    const country = obj.country ?? '';
    const range = HoverManager.rangeText_(
      SensorMath.distanceString(obj, catalogManagerInstance.getObject(ServiceLocator.getSensorManager().currentSensors[0]?.id) as DetailedSensor)
    );

    // No country: the range (if any) takes the line on its own; with neither the line is hidden
    if (country || range) {
      this.setLine2_(country, range);
    } else {
      this.hideLine2_();
    }
    this.hideLine3_();
  }

  private planet_(planetDot: PlanetDot) {
    const planetEntity = ServiceLocator.getScene().getBodyById(planetDot.name as SolarBody);

    if (!planetEntity) {
      return;
    }

    const orbitInSeconds = planetEntity.orbitalPeriod;
    const orbitPeriodInEarthDays = orbitInSeconds / 86400;

    this.setLine1Plain_(`${planetDot.name} - (${planetEntity.typeToString()})`);
    const distanceText = HoverManager.bodyDistanceText_(planetEntity);

    this.setLine2_(distanceText);
    HoverManager.setDisplay_(this.satHoverBoxNode2, distanceText ? 'block' : 'none');

    if (!Number.isFinite(orbitPeriodInEarthDays)) {
      this.hideLine3_();
    } else if (orbitPeriodInEarthDays < 1_000) {
      this.setLine3Text_(t7e('hoverManager.orbitPeriodDays').replace('{days}', orbitPeriodInEarthDays.toFixed(1)));
    } else {
      this.setLine3Text_(t7e('hoverManager.orbitPeriodYears').replace('{years}', (orbitPeriodInEarthDays / 365.25).toFixed(2)));
    }
  }

  /**
   * How far the body sits from whatever it orbits.
   *
   * A moon has no `meanDistanceToSun` - it is not a useful number for one, and reading it
   * printed "Distance from Sun: NaN AU (NaN million km)" on every moon in the hover box - so
   * moons report their orbital radius about their parent instead. The finite guard covers any
   * body that ends up with neither, which is better than putting NaN on screen.
   */
  private static bodyDistanceText_(body: Pick<CelestialBody, 'meanDistanceToSun' | 'parentBody' | 'semiMajorAxisKm'>): string {
    const { parentBody, semiMajorAxisKm } = body;

    if (parentBody && Number.isFinite(semiMajorAxisKm)) {
      return t7e('hoverManager.distanceFromParent')
        .replace('{parent}', parentBody)
        .replace('{km}', Math.round(semiMajorAxisKm as number).toLocaleString());
    }

    const distanceFromSunInAU = body.meanDistanceToSun / KM_PER_AU;

    if (!Number.isFinite(distanceFromSunInAU)) {
      return '';
    }

    return t7e('hoverManager.distanceFromSun')
      .replace('{au}', distanceFromSunInAU.toFixed(2))
      .replace('{mkm}', (body.meanDistanceToSun / 1000000).toFixed(2));
  }

  private static starConstellationLabel_(designation: string | undefined, constellation: string | undefined): string {
    return designation && constellation ? `${designation} ${constellation}` : '';
  }

  /** The name people know a star by: its own name, else its letter or number in the constellation, else its catalog number. */
  static starDisplayName(star: Star): string {
    return HoverManager.starName_(star);
  }

  private static starName_(star: Star): string {
    return (
      star.pname ||
      HoverManager.starConstellationLabel_(star.bayer, star.constellation) ||
      HoverManager.starConstellationLabel_(star.flamsteed, star.constellation) ||
      (star.hr ? `HR ${star.hr}` : star.name)
    );
  }

  private star_(star: Star): void {
    const name = HoverManager.starName_(star);
    const magText = star.vmag?.toFixed(2) ?? '?';

    this.setLine1Plain_(name);
    this.setLine2_(star.constellation ? `${star.constellation} · Mag ${magText}` : `Mag ${magText}`);
    this.setLine3Text_(star.colorTemp ? `${star.colorTemp.toLocaleString()}K` : '');
  }

  private hoverOverNothing_() {
    this.satHoverBoxDOM = <HTMLDivElement>(<unknown>getEl('sat-hoverbox'));
    if (this.satHoverBoxDOM.style.display === 'none' || !settingsManager.enableHoverOverlay) {
      return false;
    }
    const renderer = ServiceLocator.getRenderer();

    this.satHoverBoxDOM.style.display = 'none';
    renderer.setCursor('default');

    return true;
  }

  /**
   * Works out where the hover box goes; hides it and returns null when the object is off screen.
   */
  private static isScreenPosUnusable_(pos: { error?: boolean; x?: number; y?: number }): boolean {
    return Boolean(pos.error) || typeof pos.x === 'undefined' || typeof pos.y === 'undefined' || pos.x > window.innerWidth || pos.y > window.innerHeight;
  }

  private resolveHoverScreenPos_(
    obj: BaseObject,
    renderer: ReturnType<typeof ServiceLocator.getRenderer>,
    screenX?: number,
    screenY?: number
  ): { screenX: number; screenY: number } | null {
    // In polar view, getScreenCoords projects ECI positions which don't match
    // the shader-transformed polar positions — use the mouse position directly.
    const isPolarView = ServiceLocator.getMainCamera().cameraType === CameraType.POLAR_VIEW;

    if (!isPolarView || typeof screenX === 'undefined' || typeof screenY === 'undefined') {
      const satScreenPositionArray = renderer.getScreenCoords(obj);

      if (HoverManager.isScreenPosUnusable_(satScreenPositionArray)) {
        // If the mouse moves off the screen there is an intermittent error finding the screen position
        this.satHoverBoxDOM.style.display = 'none';

        /*
         * This happens when we are zoomed in and can't see the object being hovered over in the search bar.
         * errorManagerInstance.debug('Issue drawing hover box, skipping');
         */
        return null;
      }

      screenX ??= satScreenPositionArray.x;
      screenY ??= satScreenPositionArray.y;
    }

    return { screenX, screenY };
  }

  private fillHoverBox_(obj: BaseObject) {
    if (obj.isMissile()) {
      this.missile_(obj as MissileObject);
    } else if (obj.isSatellite()) {
      this.satObj_(obj as Satellite);
    } else {
      this.staticObj_(obj as LandObject);
    }
  }

  private hoverOverSomething_(id: number, screenX?: number, screenY?: number) {
    if (!ServiceLocator.getMainCamera().state.isDragging && settingsManager.enableHoverOverlay) {
      // NOTE: The radar mesurement logic breaks if you call it a SatObject

      const catalogManagerInstance = ServiceLocator.getCatalogManager();
      const renderer = ServiceLocator.getRenderer();

      const obj = catalogManagerInstance.getObject(id);

      if (!obj) {
        errorManagerInstance.log('HoverManager: hoverOverSomething_ no object found');

        return;
      }

      const screenPos = this.resolveHoverScreenPos_(obj, renderer, screenX, screenY);

      if (!screenPos) {
        return;
      }

      this.refreshNodes_();

      this.fillHoverBox_(obj);

      const style = {
        display: 'flex',
        left: `${screenPos.screenX + 20}px`,
        top: `${screenPos.screenY - 10}px`,
      };

      Object.assign(this.satHoverBoxDOM.style, style);

      renderer.setCursor('pointer');
    }
  }

  private launchSite_(launchSite: LaunchSite) {
    this.setLine1Plain_(launchSite.name ?? t7e('hoverManager.unknownLaunchSite'));
    this.setLine2_(launchSite.site ?? t7e('hoverManager.unknownSite'));
    this.setLine3Text_(launchSite.country ?? t7e('hoverManager.unknownCountry'));
  }

  private launchFacility_(landObj: LandObject | LaunchSite) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    const launchSite = StringExtractor.extractLaunchSite(landObj.name);

    this.setLine1Plain_(`${launchSite.site}, ${launchSite.country}`);
    this.setLine2_(
      spaceObjType2Str(landObj.type),
      HoverManager.rangeText_(SensorMath.distanceString(landObj, catalogManagerInstance.getObject(ServiceLocator.getSensorManager().currentSensors[0]?.id) as DetailedSensor))
    );
    this.hideLine3_();
  }

  private missile_(missile: MissileObject) {
    this.setLine1Pair_(missile.name, missile.desc, { spaced: false });
    this.hideLine2_();
    this.hideLine3_();
  }

  private satObj_(sat: Satellite) {
    if (!settingsManager.enableHoverOverlay) {
      return;
    }

    // Use this as a default if no UI
    if (settingsManager.disableUI || settingsManager.isEPFL) {
      this.updateSatObjMinimal_(sat);
    } else {
      const { confidenceScoreString, color } = HoverManager.confidenceDisplay_(sat);

      this.setLine1Pair_(sat.name, confidenceScoreString, { flagClass: country2flagIcon(sat.country), color, spaced: true });

      // Synthetic JSC Vimpel objects carry a placeholder catalog number ("0").
      if (sat.sccNum && !isSyntheticVimpel(sat)) {
        this.setLine2_(`NORAD: ${sat.sccNum}`);
      } else {
        this.setLine2_(HoverManager.getLaunchYear(sat));
      }

      this.updateSatNode3_(sat);
    }
  }

  /** The "(score)" text and its colour for the hover card name line; blank and black when confidence levels are off. */
  private static confidenceDisplay_(sat: Satellite): { confidenceScoreString: string; color: string } {
    let confidenceScoreString = '';
    let color: string = 'black';

    if (settingsManager.isShowConfidenceLevels) {
      const confidenceScore = getConfidence(sat);

      color = CONFIDENCE_BAND_CSS_COLOR[confidenceBand(confidenceScore)];

      confidenceScoreString = ` (${confidenceScore.toString()})`;

      if (settingsManager.dataSources.externalTLEsOnly) {
        confidenceScoreString = ` (${t7e('hoverManager.external')})`;
        color = 'gray';
      }
    }

    return { confidenceScoreString, color };
  }

  /** Third line of the hover card: next pass, ECI state, launch year, or hidden. */
  private updateSatNode3_(sat: Satellite) {
    const sensorManagerInstance = ServiceLocator.getSensorManager();

    if (sensorManagerInstance.isSensorSelected() && settingsManager.isShowNextPass) {
      this.setLine3Text_(SensorMath.nextpass(sat));
    } else if (settingsManager.isEciOnHover) {
      this.showEciVel_(sat);
    } else if (!isSyntheticVimpel(sat) && sat.sccNum) {
      // Without an sccNum, line 2 already shows the launch line; repeating it read "Launched: Planned" twice.
      this.setLine3Text_(HoverManager.getLaunchYear(sat));
    } else {
      this.hideLine3_();
    }
  }

  private updateSatObjMinimal_(sat: Satellite) {
    this.setLine1Plain_(sat.name);
    this.setLine2_(settingsManager.isEPFL ? HoverManager.getLaunchYear(sat) : sat.sccNum);
    let country = StringExtractor.extractCountry(sat.country);

    country = country.length > 0 ? country : t7e('Common.unknown');
    this.setLine3Flag_(country, country2flagIcon(sat.country));
  }

  private static getLaunchYear(sat: Satellite) {
    if (sat instanceof OemSatellite) {
      return HoverManager.oemLaunchYear_(sat);
    }
    if (sat.type === SpaceObjectType.NOTIONAL) {
      return t7e('hoverManager.launchedPlanned');
    }
    // Synthetic JSC Vimpel objects have no COSPAR ID; real ones on a Vimpel elset keep theirs.
    if (isSyntheticVimpel(sat) || !sat.intlDes) {
      return t7e('hoverManager.launchedUnknown');
    }

    return HoverManager.designatorLaunchYear_(sat.intlDes);
  }

  private static oemLaunchYear_(sat: OemSatellite) {
    // OEM objects default to NOTIONAL, but they are flown or flying spacecraft (Lucy launched in 2021),
    // never "planned". Use a real international designator when the file carries one.
    const designatorYear = /^(?<year>\d{4})-\d{3}/u.exec(sat.intlDes)?.groups?.year;

    return designatorYear ? HoverManager.launchedText_(designatorYear) : t7e('hoverManager.launchedUnknown');
  }

  private static designatorLaunchYear_(intlDes: string) {
    const launchYear = Number.parseInt(intlDes.slice(2, 4));

    if (launchYear >= 0 && launchYear < 57) {
      return HoverManager.launchedText_(`20${launchYear.toString().padStart(2, '0')}`);
    } else if (launchYear >= 57 && launchYear < 100) {
      return HoverManager.launchedText_(`19${launchYear.toString().padStart(2, '0')}`);
    }

    return t7e('hoverManager.launchedUnknown');
  }

  /** "Launched: 2021" (Chinese runs the label into the year with no separator). */
  private static launchedText_(year: string): string {
    return i18next.language === 'zh' ? `${t7e('hoverManager.launched')}${year}` : `${t7e('hoverManager.launched')}: ${year}`;
  }

  private showEciVel_(sat: Satellite) {
    const parts = this.ensureParts_();
    const { position, velocity } = sat;
    const texts = parts.eciTexts;

    HoverManager.setText_(parts.text3, '');
    HoverManager.setDisplay_(parts.flagRow3, 'none');
    HoverManager.setText_(parts.flagSep3, '');
    HoverManager.setText_(parts.country3, '');
    HoverManager.setText_(texts[0], t7e('hoverManager.position'));
    HoverManager.setText_(texts[1], `X: ${position.x.toFixed(2)} km`);
    HoverManager.setText_(texts[2], `Y: ${position.y.toFixed(2)} km`);
    HoverManager.setText_(texts[3], `Z: ${position.z.toFixed(2)} km`);
    HoverManager.setText_(texts[4], t7e('hoverManager.velocity'));
    HoverManager.setText_(texts[5], `Ẋ: ${velocity.x.toFixed(2)} km/s`);
    HoverManager.setText_(texts[6], `Ẏ: ${velocity.y.toFixed(2)} km/s`);
    HoverManager.setText_(texts[7], `Ż: ${velocity.z.toFixed(2)} km/s`);
    HoverManager.setDisplay_(parts.eciDiv, 'flex');
  }

  private showHoverDetails_(id: number, satX?: number, satY?: number) {
    if (typeof this.satHoverBoxDOM === 'undefined' || this.satHoverBoxDOM === null) {
      return;
    }

    if (id === -1) {
      this.hoverOverNothing_();
    } else {
      this.hoverOverSomething_(id, satX, satY);
    }
  }

  private staticObj_(obj: DetailedSensor | LandObject | LaunchSite | Star) {
    if (obj.type === SpaceObjectType.LAUNCH_SITE) {
      this.launchSite_(obj as LaunchSite);
    } else if (obj.type === SpaceObjectType.LAUNCH_FACILITY) {
      this.launchFacility_(obj as LaunchSite);
    } else if (obj.type === SpaceObjectType.CONTROL_FACILITY) {
      this.controlFacility_(obj as LaunchSite);
    } else if (HoverManager.isPlanetaryType_(obj.type)) {
      this.planet_(obj as unknown as PlanetDot);
    } else if (obj.type === SpaceObjectType.STAR) {
      this.star_(obj as Star);
    } else {
      // It is a Sensor at this point
      this.sensor_(obj as DetailedSensor);
    }
  }

  private static isPlanetaryType_(type: SpaceObjectType): boolean {
    return PLANETARY_TYPES_.has(type);
  }

  private sensor_(sensor: DetailedSensor) {
    const isTelescope = sensor.type === SpaceObjectType.OPTICAL;

    this.setLine1Plain_(sensor.name);
    this.setLine2_(sensor.country ?? t7e('Common.unknown'));
    this.setLine3Text_(!isTelescope && sensor.freqBand ? `${sensor.system} (${sensor.freqBand})` : (sensor.system ?? t7e('Common.unknown')));
  }

  /**
   * The internal method that actually updates the hover.
   * TODO: Rename this
   */
  private updateHover_(id: number) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const orbitManagerInstance = ServiceLocator.getOrbitManager();

    this.currentHoverId = id;

    const obj = catalogManagerInstance.objectCache[id];

    if (id !== -1 && obj && obj.type !== SpaceObjectType.STAR) {
      orbitManagerInstance.setHoverOrbit(id);
    } else {
      orbitManagerInstance.clearHoverOrbit();
    }
    this.setHover(id);
  }

  setHover(i: number): void {
    if (typeof i === 'undefined' || i === null) {
      errorManagerInstance.debug('setHover called with no id');

      return;
    }

    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    const gl = ServiceLocator.getRenderer().gl;

    this.hoveringSat = i;
    if (i === this.lasthoveringSat) {
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, colorSchemeManagerInstance.colorBuffer);

    const primarySatId = FocusTarget.getInstance().primaryId;
    const isLastHoverNeedsUpdate = this.lasthoveringSat !== -1 && this.lasthoveringSat !== primarySatId;
    const isNewHHoverNeedsUpdate = this.hoveringSat !== -1 && this.hoveringSat !== primarySatId;

    this.setHoverDotColor_(gl, isLastHoverNeedsUpdate, isNewHHoverNeedsUpdate, colorSchemeManagerInstance);
    this.setHoverDotSize_(gl, isLastHoverNeedsUpdate, isNewHHoverNeedsUpdate);

    this.lasthoveringSat = this.hoveringSat;
  }

  private setHoverDotColor_(gl: WebGL2RenderingContext, isLastHoverNeedsUpdate: boolean, isNewHHoverNeedsUpdate: boolean, colorSchemeManagerInstance: ColorSchemeManager) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    // If Old Select Sat Picked Color it Correct Color
    if (isLastHoverNeedsUpdate) {
      const hoveredSatellite = catalogManagerInstance.getObject(this.lasthoveringSat);

      if (hoveredSatellite) {
        // Todo what if this is a group color scheme?
        const newColor =
          colorSchemeManagerInstance.currentColorScheme?.update(hoveredSatellite).color ?? colorSchemeManagerInstance.currentColorSchemeUpdate(hoveredSatellite).color;

        colorSchemeManagerInstance.colorData[this.lasthoveringSat * 4] = newColor[0]; // R
        colorSchemeManagerInstance.colorData[this.lasthoveringSat * 4 + 1] = newColor[1]; // G
        colorSchemeManagerInstance.colorData[this.lasthoveringSat * 4 + 2] = newColor[2]; // B
        colorSchemeManagerInstance.colorData[this.lasthoveringSat * 4 + 3] = newColor[3]; // A

        gl.bufferSubData(gl.ARRAY_BUFFER, this.lasthoveringSat * 4 * 4, new Float32Array(newColor));
        ServiceLocator.getDotsManager().edits.onColorChanged(this.lasthoveringSat, newColor);
      }
    }

    // If New Hover Sat Picked Color it
    if (isNewHHoverNeedsUpdate) {
      gl.bufferSubData(gl.ARRAY_BUFFER, this.hoveringSat * 4 * 4, new Float32Array(settingsManager.hoverColor));
      ServiceLocator.getDotsManager().edits.onColorChanged(this.hoveringSat, settingsManager.hoverColor);
    }
  }

  private setHoverDotSize_(gl: WebGL2RenderingContext, isLastHoverNeedsUpdate: boolean, isNewHHoverNeedsUpdate: boolean) {
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    if (isLastHoverNeedsUpdate) {
      dotsManagerInstance.sizeData[this.lasthoveringSat] = dotsManagerInstance.getSize(this.lasthoveringSat);
      gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.size);
      gl.bufferSubData(gl.ARRAY_BUFFER, this.lasthoveringSat, new Int8Array([dotsManagerInstance.sizeData[this.lasthoveringSat]]));
      dotsManagerInstance.edits.onStatusChanged();
    }

    if (isNewHHoverNeedsUpdate) {
      dotsManagerInstance.sizeData[this.hoveringSat] = DotStatus.Hover;
      gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.size);
      gl.bufferSubData(gl.ARRAY_BUFFER, this.hoveringSat, new Int8Array([DotStatus.Hover]));
      dotsManagerInstance.edits.onStatusChanged();
    }
  }
}
