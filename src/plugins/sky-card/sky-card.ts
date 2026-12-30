import {
  CameraType,
  EventBus,
  EventBusEvent,
  focusDeepSpaceSatellite,
  getEl,
  getSensors,
  getSimTime,
  KeepTrackPlugin,
  keepTrackApi,
  type SkyBody,
  type SkyObject,
  type SkySpacecraft,
  type SkyStar,
  settingsManager,
  t7e,
} from '@keeptrack/plugin-api';
import { describeZoneShort, formatInTimeZone, getDisplayTimeZone } from '@keeptrack/plugin-api/catalog';
import './sky-card.css';
import { BODY_MAPS } from './map-credits';
import { bodyMagnitude, isNamedBody, type SkyPlace, type SkyPosition, sightingOf } from './sky-position';

export type { SkyPosition } from './sky-position';

/** One line of facts. */
export interface SkyCardRow {
  label: string;
  value: string;
}

/** Who made the picture, and the terms it is shared under. */
export interface SkyCardCredit {
  text: string;
  url: string;
  license: string;
  /** Null for the public domain. */
  licenseUrl: string | null;
}

/** What a card shows. All texts are plain text, already in the user's language. */
export interface SkyCardContent {
  title: string;
  /** What it is, for example "Star" or "Spiral galaxy". */
  subtitle: string;
  description?: string;
  /** Facts that do not change; the card adds constellation, direction, rise and set below them. */
  rows: readonly SkyCardRow[];
  position: SkyPosition | null;
  credit?: SkyCardCredit | readonly SkyCardCredit[];
  /** The button at the bottom. This is the only way a card moves the camera. */
  action?: { label: string; run: () => void };
}

const KM_PER_AU = 149_597_870.7;
const DAYS_PER_YEAR = 365.25;
/** The card follows the simulation clock, but text that changes faster than this cannot be read. */
const REFRESH_MS = 1000;

/**
 * The card that opens when the user clicks something on the sky. A click never moves the camera; the card's button does.
 * Other plugins open one with {@link show}.
 */
export class SkyCardPlugin extends KeepTrackPlugin {
  readonly id = 'SkyCardPlugin';
  dependencies_ = [];
  protected optionalDependencies_: string[] = ['PlanetsMenuPlugin'];

  private card_: HTMLElement | null = null;
  private content_: SkyCardContent | null = null;
  private lastRefreshMs_ = 0;
  private lastRows_ = '';

  private static t_(key: string): string {
    return t7e(`plugins.SkyCardPlugin.${key}` as Parameters<typeof t7e>[0]);
  }

  addJs(): void {
    super.addJs();
    const bus = EventBus.getInstance();

    bus.on(EventBusEvent.skyObjectClicked, (object: SkyObject) => this.onSkyObjectClicked_(object));
    // A satellite opens the info box in the same place. A click on nothing also arrives here, as an empty selection.
    bus.on(EventBusEvent.selectSatData, () => this.hide());
    bus.on(EventBusEvent.updateLoop, () => this.refreshIfDue_());
    document.addEventListener('keydown', this.onKeyDown_);
  }

  protected override onDestroy(): void {
    document.removeEventListener('keydown', this.onKeyDown_);
    this.card_?.remove();
    this.card_ = null;
    this.content_ = null;
  }

  get isOpen(): boolean {
    return this.content_ !== null;
  }

  /** Opens the card, or replaces what it shows. */
  show(content: SkyCardContent): void {
    this.content_ = content;
    this.card_ ??= this.build_();
    this.fill_(this.card_, content);
    this.lastRows_ = '';
    this.refresh_();
    this.card_.hidden = false;
    this.card_.scrollTop = 0;
  }

  hide(): void {
    this.content_ = null;
    if (this.card_) {
      this.card_.hidden = true;
    }
  }

  private readonly onKeyDown_ = (evt: KeyboardEvent): void => {
    const target = evt.target instanceof Element ? evt.target : null;

    if (evt.key === 'Escape' && this.isOpen && !target?.closest('input, textarea, select, [contenteditable="true"], dialog')) {
      // This press is used; a side menu stays open.
      evt.preventDefault();
      this.hide();
    }
  };

  private onSkyObjectClicked_(object: SkyObject): void {
    if (object.kind === 'star') {
      // Stars behind the globe are a backdrop, and easy to hit by accident. They are the subject only from the ground.
      const { cameraType } = keepTrackApi.getMainCamera();

      if (cameraType === CameraType.ASTRONOMY || cameraType === CameraType.PLANETARIUM) {
        this.show(SkyCardPlugin.starContent_(object));
      }

      return;
    }
    this.show(object.kind === 'body' ? this.bodyContent_(object) : this.spacecraftContent_(object));
  }

  private static starContent_(star: SkyStar): SkyCardContent {
    const t = SkyCardPlugin.t_;
    const rows: SkyCardRow[] = [];

    if (star.magnitude !== null) {
      rows.push({ label: t('brightness'), value: t('magnitude').replace('{mag}', star.magnitude.toFixed(1)) });
    }
    if (star.temperatureK !== null) {
      rows.push({ label: t('temperature'), value: `${Math.round(star.temperatureK).toLocaleString()} K` });
    }

    return { title: star.name, subtitle: t('star'), rows, position: { kind: 'fixed', raDeg: (star.ra * 180) / Math.PI, decDeg: (star.dec * 180) / Math.PI } };
  }

  private bodyContent_(body: SkyBody): SkyCardContent {
    const t = SkyCardPlugin.t_;
    const rows: SkyCardRow[] = [];
    const isEarth = body.name === 'Earth';

    if (isNamedBody(body.name)) {
      rows.push({ label: t('brightness'), value: t('magnitude').replace('{mag}', bodyMagnitude(body.name, getSimTime()).toFixed(1)) });
    }
    if (body.orbitRadiusKm !== null) {
      rows.push(
        body.parent
          ? { label: t('distanceFrom').replace('{parent}', body.parent), value: `${Math.round(body.orbitRadiusKm).toLocaleString()} km` }
          : { label: t('distanceFromSun'), value: `${(body.orbitRadiusKm / KM_PER_AU).toFixed(2)} AU` }
      );
    }
    if (body.orbitPeriodDays !== null) {
      const isLong = body.orbitPeriodDays >= 1000;
      const amount = (isLong ? body.orbitPeriodDays / DAYS_PER_YEAR : body.orbitPeriodDays).toFixed(1);

      rows.push({ label: t('orbit'), value: t(isLong ? 'years' : 'days').replace('{n}', amount) });
    }
    const menu = this.optionalPlugin_('PlanetsMenuPlugin');
    const map = BODY_MAPS[body.name];

    return {
      title: body.name,
      subtitle: body.typeText,
      description: map?.noteKey && t(map.noteKey),
      credit: map?.credits,
      rows,
      position: isEarth ? null : SkyCardPlugin.positionOf_(body.name),
      action: menu?.canVisit(body.name) && settingsManager.centerBody !== body.name ? this.flyAction_(body.name, () => menu.changePlanet(body.name)) : undefined,
    };
  }

  private spacecraftContent_(craft: SkySpacecraft): SkyCardContent {
    return {
      title: craft.name,
      subtitle: SkyCardPlugin.t_('spacecraft'),
      rows: [],
      position: SkyCardPlugin.positionOf_(craft.name),
      action: (settingsManager.centerBody as string) === craft.name ? undefined : this.flyAction_(craft.name, () => focusDeepSpaceSatellite(craft.name)),
    };
  }

  private flyAction_(name: string, fly: () => void): SkyCardContent['action'] {
    return {
      label: SkyCardPlugin.t_('flyTo').replace('{name}', name),
      run: () => {
        this.hide();
        fly();
      },
    };
  }

  private static positionOf_(name: string): SkyPosition {
    return isNamedBody(name) ? { kind: 'solarSystem', name } : { kind: 'followed', read: () => keepTrackApi.getScene().getBody(name)?.position ?? null };
  }

  private build_(): HTMLElement {
    const card = document.createElement('section');

    card.id = 'sky-card';
    card.className = 'sky-card';
    card.setAttribute('aria-labelledby', 'sky-card-title');
    card.innerHTML = `
      <div class="sky-card-head">
        <h2 id="sky-card-title" class="sky-card-title" aria-live="polite"></h2>
        <button type="button" class="sky-card-close">&times;</button>
      </div>
      <div class="sky-card-subtitle"></div>
      <p class="sky-card-text"></p>
      <dl class="sky-card-rows"></dl>
      <p class="sky-card-note"></p>
      <button type="button" class="sky-card-fly"></button>
      <p class="sky-card-credit"></p>`;
    const close = card.querySelector<HTMLButtonElement>('.sky-card-close')!;

    close.setAttribute('aria-label', SkyCardPlugin.t_('close'));
    close.addEventListener('click', () => this.hide());
    card.querySelector('.sky-card-fly')!.addEventListener('click', () => this.content_?.action?.run());
    document.body.appendChild(card);

    return card;
  }

  private fill_(card: HTMLElement, content: SkyCardContent): void {
    const fly = card.querySelector<HTMLButtonElement>('.sky-card-fly')!;

    card.querySelector('.sky-card-title')!.textContent = content.title;
    card.querySelector('.sky-card-subtitle')!.textContent = content.subtitle;
    card.querySelector('.sky-card-text')!.textContent = content.description ?? '';
    fly.textContent = content.action?.label ?? '';
    fly.hidden = !content.action;
    card.querySelector('.sky-card-credit')!.replaceChildren(...SkyCardPlugin.creditNodes_([content.credit ?? []].flat()));
  }

  private static creditNodes_(credits: readonly SkyCardCredit[]): Node[] {
    const link = (text: string, url: string): HTMLAnchorElement => {
      const a = document.createElement('a');

      a.textContent = text;
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';

      return a;
    };

    return credits.flatMap((credit, i) => [
      document.createTextNode(i === 0 ? `${SkyCardPlugin.t_('picture')} ` : '; '),
      link(credit.text, credit.url),
      document.createTextNode(', '),
      credit.licenseUrl ? link(credit.license, credit.licenseUrl) : document.createTextNode(credit.license),
    ]);
  }

  private refreshIfDue_(): void {
    if (this.isOpen && performance.now() - this.lastRefreshMs_ >= REFRESH_MS) {
      this.refresh_();
    }
  }

  /** Brings direction, rise and set up to date with the clock and the chosen sensor. */
  private refresh_(): void {
    const content = this.content_;

    if (!content || !this.card_) {
      return;
    }
    this.lastRefreshMs_ = performance.now();
    SkyCardPlugin.moveBesideInfoBox_(this.card_);
    const place = SkyCardPlugin.place_();
    const rows = [...content.rows, ...SkyCardPlugin.sightingRows_(content.position, place)];
    const key = JSON.stringify([rows, place === null]);

    // Only touch the page when something on the card reads differently.
    if (key === this.lastRows_) {
      return;
    }
    this.lastRows_ = key;
    const list = this.card_.querySelector('.sky-card-rows')!;

    list.replaceChildren(
      ...rows.flatMap(({ label, value }) => {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');

        dt.textContent = label;
        dd.textContent = value;

        return [dt, dd];
      })
    );
    this.card_.querySelector('.sky-card-note')!.textContent = content.position && !place ? SkyCardPlugin.t_('needsSensor') : '';
  }

  /** A satellite can stay selected while the user looks at a planet; both then show side by side where there is room. */
  private static moveBesideInfoBox_(card: HTMLElement): void {
    const box = getEl('sat-infobox', true)?.getBoundingClientRect();
    const isBeside = !!box && box.width > 0 && innerWidth >= 1024 && box.left > innerWidth / 2;
    const right = isBeside ? `${Math.round(innerWidth - box.left + 12)}px` : '';

    if (card.style.right !== right) {
      card.style.right = right;
    }
  }

  private static place_(): SkyPlace | null {
    const sensor = getSensors().currentSensors[0];

    return sensor ? { latDeg: sensor.lat, lonDeg: sensor.lon, altKm: sensor.alt ?? 0 } : null;
  }

  private static sightingRows_(position: SkyPosition | null, place: SkyPlace | null): SkyCardRow[] {
    const sighting = position ? sightingOf(position, place, getSimTime()) : null;

    if (!sighting) {
      return [];
    }
    const t = SkyCardPlugin.t_;
    const rows: SkyCardRow[] = [{ label: t('constellation'), value: sighting.constellation }];
    const { local } = sighting;

    if (!local) {
      return rows;
    }
    rows.push({
      label: t('now'),
      value: local.altitudeDeg > 0 ? t('azEl').replace('{az}', local.azimuthDeg.toFixed(0)).replace('{el}', local.altitudeDeg.toFixed(0)) : t('belowHorizon'),
    });
    if (local.visibility !== 'both') {
      rows.push({ label: t(local.visibility === 'alwaysUp' ? 'sets' : 'rises'), value: t('never') });

      return rows;
    }
    if (local.riseMs !== null) {
      rows.push({ label: t('rises'), value: SkyCardPlugin.clock_(local.riseMs) });
    }
    if (local.setMs !== null) {
      rows.push({ label: t('sets'), value: SkyCardPlugin.clock_(local.setMs) });
    }

    return rows;
  }

  /** Hours and minutes in the time zone the user chose for the app. */
  private static clock_(ms: number): string {
    const zone = getDisplayTimeZone();

    return `${formatInTimeZone(ms, zone).time.slice(0, 5)} ${describeZoneShort(ms, zone)}`;
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SkyCardPlugin: SkyCardPlugin;
  }
}
