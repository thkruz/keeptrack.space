import { ServiceLocator } from '@app/engine/core/service-locator';
import { BaseObject, Satellite } from '@ootk/src/main';
import { MissileObject } from './catalog-manager/MissileObject';
import { CatalogSearch } from './catalog-search';
import { getCountryMapList } from './catalogs/countries';

export enum GroupType {
  ALL = 0,
  YEAR = 1,
  YEAR_OR_LESS = 2,
  INTLDES = 3,
  NAME_REGEX = 4,
  COUNTRY = 5,
  COUNTRY_REGEX = 6,
  SHAPE_STRING = 7,
  BUS_STRING = 8,
  SCC_NUM = 9,
  ID_LIST = 10,
  PAYLOAD_NAME_REGEX = 11,
}

export type GroupData = {
  [GroupType.ALL]: undefined;
  [GroupType.YEAR]: number;
  [GroupType.YEAR_OR_LESS]: number;
  [GroupType.INTLDES]: string[];
  [GroupType.NAME_REGEX]: RegExp;
  [GroupType.COUNTRY]: string;
  [GroupType.COUNTRY_REGEX]: RegExp;
  [GroupType.SHAPE_STRING]: string;
  [GroupType.BUS_STRING]: string;
  // sccNum2Id accepts any of: numeric, alpha-5 ("T0001"), 6-digit numeric,
  // or extended 7+ digit string. Accept both shapes so constellations can be
  // built from mixed-form ID lists without a caller-side parseInt.
  [GroupType.SCC_NUM]: (number | string)[];
  [GroupType.ID_LIST]: number[];
  [GroupType.PAYLOAD_NAME_REGEX]: RegExp;
};

export class ObjectGroup<T extends GroupType> {
  ids: number[] = [];
  /** When true the group's member orbit lines are not drawn (set by Hide Others for its own temporary group). */
  isOverlayHidden = false;

  constructor(type: T, data: GroupData[T] | null = null) {
    const objData = ServiceLocator.getCatalogManager().objectCache;

    if (this.initFromSats_(type, data) || this.initFromNames_(type, data, objData) || this.initFromIdentifiers_(type, data, objData)) {
      return;
    }

    throw new Error('Unknown group type');
  }

  /** Groups chosen by a satellite attribute (launch year, country, shape, bus). */
  private initFromSats_(type: T, data: GroupData[T] | null): boolean {
    switch (type) {
      case GroupType.YEAR:
        this.ids = CatalogSearch.year(ServiceLocator.getCatalogManager().getSats(), data as GroupData[GroupType.YEAR])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .filter((sat: Satellite) => typeof sat.id !== 'undefined' && !sat.isStatic())
          .map((sat: Satellite) => sat.id);
        return true;
      case GroupType.YEAR_OR_LESS:
        this.ids = CatalogSearch.yearOrLess(ServiceLocator.getCatalogManager().getSats(), data as GroupData[GroupType.YEAR_OR_LESS])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .filter((sat: Satellite) => typeof sat.id !== 'undefined' && !sat.isStatic())
          .map((sat: Satellite) => sat.id);
        return true;
      case GroupType.COUNTRY:
        this.createGroupByCountry_(data as GroupData[GroupType.COUNTRY], ServiceLocator.getCatalogManager().getSats());
        return true;
      case GroupType.COUNTRY_REGEX:
        this.ids = CatalogSearch.country(ServiceLocator.getCatalogManager().getSats(), data as GroupData[GroupType.COUNTRY_REGEX])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((obj: BaseObject) => obj.id);
        return true;
      case GroupType.SHAPE_STRING:
        this.ids = CatalogSearch.shape(ServiceLocator.getCatalogManager().getSats(), data as GroupData[GroupType.SHAPE_STRING])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((sat: Satellite) => sat.id);
        return true;
      case GroupType.BUS_STRING:
        this.ids = CatalogSearch.bus(ServiceLocator.getCatalogManager().getSats(), data as GroupData[GroupType.BUS_STRING])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((sat: Satellite) => sat.id);
        return true;
      default:
        return false;
    }
  }

  /** Groups chosen by an object-name pattern. */
  private initFromNames_(type: T, data: GroupData[T] | null, objData: BaseObject[]): boolean {
    switch (type) {
      case GroupType.NAME_REGEX:
        this.ids = CatalogSearch.objectName(objData, data as GroupData[GroupType.NAME_REGEX])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((obj: BaseObject) => obj.id);
        return true;
      case GroupType.PAYLOAD_NAME_REGEX:
        this.ids = CatalogSearch.objectName(objData, data as GroupData[GroupType.PAYLOAD_NAME_REGEX])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .filter((obj: BaseObject) => obj.isPayload())
          .map((obj: BaseObject) => obj.id);
        return true;
      default:
        return false;
    }
  }

  /** Groups chosen by explicit identifiers, or every satellite. */
  private initFromIdentifiers_(type: T, data: GroupData[T] | null, objData: BaseObject[]): boolean {
    switch (type) {
      case GroupType.ALL:
        objData.every((sat) => {
          if (sat.isSatellite()) {
            this.ids.push(sat.id);
          }
          // Stop when we hit the max number of orbits to display

          return this.ids.length <= settingsManager.maxOrbitsDisplayed;
        });
        return true;
      case GroupType.INTLDES:
        this.ids = (data as GroupData[GroupType.INTLDES])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((intlDes: string) => ServiceLocator.getCatalogManager().intlDes2id(intlDes))
          .filter((id: number | null): id is number => id !== null);
        return true;
      case GroupType.SCC_NUM:
        this.ids = (data as GroupData[GroupType.SCC_NUM])
          // .slice(0, settingsManager.maxOrbitsDisplayed)
          .map((sccNum) => ServiceLocator.getCatalogManager().sccNum2Id(sccNum))
          .filter((id: number | null): id is number => id !== null);
        return true;
      case GroupType.ID_LIST:
        this.ids = (data as GroupData[GroupType.ID_LIST]).slice(0, settingsManager.maxOrbitsDisplayed).map((id: number) => id);
        return true;
      default:
        return false;
    }
  }

  hasObject = (id: number) => this.ids.indexOf(id) !== -1;

  // What calls the orbit buffer when selected a group from the menu.
  updateOrbits = (): this => {
    const orbitManagerInstance = ServiceLocator.getOrbitManager();

    this.ids.forEach((id) => {
      const obj = ServiceLocator.getCatalogManager().objectCache[id];

      if (obj.isMissile()) {
        orbitManagerInstance.updateOrbitBuffer(obj.id, obj as MissileObject);
      } else {
        orbitManagerInstance.updateOrbitBuffer(id);
      }
    });

    return this;
  };

  private createGroupByCountry_(data: GroupData[GroupType.COUNTRY], satData: Satellite[]) {
    const countryValues = getCountryGroupValues(data);

    // Exclude analyst sats from country groups. They are tagged explicitly via
    // `country === 'ANALSAT'` in catalog-loader.
    this.ids = satData.filter((sat: Satellite) => isInCountryGroup(sat.country, countryValues)).map((sat: Satellite) => sat.id);
  }
}

/**
 * The set of `sat.country` values a COUNTRY group matches: each `|`-separated code plus
 * its mapped name from getCountryMapList(). Empty and unmapped entries are dropped; an
 * unmapped code used to add '' to the set, which matched every object with no country.
 */
export const getCountryGroupValues = (data: string): Set<string> => {
  const codes = data.split('|');
  const countryMap = getCountryMapList() as Record<string, string | undefined>;
  const values = new Set<string>();

  for (const code of codes) {
    if (code) {
      values.add(code);
    }
    const mapped = countryMap[code];

    if (typeof mapped === 'string' && mapped !== '') {
      values.add(mapped);
    }
  }

  return values;
};

/** True when an object with this country value belongs to the country group (ANALSAT never does). */
export const isInCountryGroup = (country: string | undefined, countryValues: Set<string>): boolean =>
  typeof country === 'string' && country !== '' && country !== 'ANALSAT' && countryValues.has(country);
