/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * catalog-search.ts provides static methods for filtering and searching through an
 * array of satellite data.
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { BaseObject, CatalogSource, Degrees, Minutes, Satellite, SpaceObjectType } from '@ootk/src/main';
import { isSyntheticVimpel } from './synthetic-vimpel';

/**
 * The CatalogSearch class provides static methods for filtering and searching through an array of satellite data.
 * It includes methods for filtering by various properties such as 'bus', 'country', 'shape', and 'objectName'.
 * It also includes methods for finding satellites in a similar orbit to a given satellite and finding reentry objects.
 *
 * @example
 * // Filtering by 'bus'
 * const filteredByBus = CatalogSearch.bus(satData, 'busValue');
 *
 * // Filtering by 'country'
 * const filteredByCountry = CatalogSearch.country(satData, /USA/);
 *
 * // Finding objects by orbit
 * const similarOrbitObjects = CatalogSearch.findObjsByOrbit(satData, Satellite, 2, 5, 0);
 *
 * // Finding reentry objects
 * const reentryObjects = CatalogSearch.findReentry(satData, 100);
 *
 * // Filtering by 'objectName'
 * const filteredByObjectName = CatalogSearch.objectName(satData, /Satellite/);
 *
 * // Filtering by 'shape'
 * const filteredByShape = CatalogSearch.shape(satData, 'shapeValue');
 */
/** Fragments of these breakups count as launched in the breakup year (two digits). */
const BREAKUPS_ = [
  // 2007 Fengyun 1C ASAT Event
  { designators: ['1999-025'], parents: ['1999-025A'], fromYear: 7 },
  // 2009 Cosmos Iridium Collision
  { designators: ['1993-036', '1997-051'], parents: ['1993-036A', '1997-051A'], fromYear: 9 },
  // 2021 Cosmos 2542 ASAT Event
  { designators: ['1982-092'], parents: ['1982-092A', '1982-092B'], fromYear: 21 },
];

interface OrbitBounds_ {
  now: Date;
  normalizedSatRaan: number;
  raanMargin: number;
  minRaan: number;
  maxRaan: number;
  minInclination: number;
  maxInclination: number;
  minPeriod: number;
  maxPeriod: number;
}

export class CatalogSearch {
  /**
   * Filters the given array of Satellite based on the 'bus' property.
   *
   * @param satData - The array of Satellite to filter.
   * @param text - The value to compare the 'bus' property of each Satellite against.
   * @returns An array of Satellite where the 'bus' property matches the given text.
   */
  static bus(satData: Satellite[], text: string): Satellite[] {
    return this.byProp(satData, 'bus', text);
  }

  /**
   * Filters the satellite data based on the country name.
   *
   * @static
   * @param {Satellite[]} satData - The array of satellite data to filter.
   * @param {RegExp} regex - The regular expression to match against the country name.
   * @returns {Satellite[]} The filtered array of satellite data.
   */
  static country(satData: Satellite[], regex: RegExp): Satellite[] {
    return satData.filter((sat) => typeof sat.name === 'string' && sat.country.match(regex));
  }

  /**
   * This static method finds satellite objects that are in a similar orbit to a given satellite.
   * It does this by filtering the provided array of satellite data based on the period, inclination, and RAAN of the given satellite.
   * The method uses a margin of error for the inclination and RAAN values to allow for slight differences in orbits.
   *
   * If periodMargin is set to 0, the method will use a 10% margin of error for the period value.
   *
   * @param {Satellite[]} satData - An array of satellite objects to search through.
   * @param {Satellite} sat - The satellite object to compare other satellites to.
   * @param {Degrees} [incMargin=2] - The margin of error for the inclination value in degrees.
   * @param {Degrees} [raanMargin=5] - The margin of error for the RAAN value in degrees.
   * @param {Minutes} [periodMargin=0] - The margin of error for the period value in minutes.
   *
   * @returns {number[]} - An array of satellite IDs that are in a similar orbit to the given satellite.
   */
  static findObjsByOrbit(satData: Satellite[], sat: Satellite, incMargin: Degrees = <Degrees>2, raanMargin: Degrees = <Degrees>5, periodMargin: Minutes = <Minutes>0): number[] {
    const INC_MARGIN = incMargin;
    const RAAN_MARGIN = raanMargin;

    const maxPeriod = periodMargin === 0 ? sat.period * 1.1 : sat.period + periodMargin;
    const minPeriod = periodMargin === 0 ? sat.period * 0.9 : sat.period - periodMargin;

    const maxInclination = sat.inclination + INC_MARGIN;
    const minInclination = sat.inclination - INC_MARGIN;

    const now = new Date();
    const normalizedSatRaan = sat.normalizeRaan(now);
    let maxRaan = normalizedSatRaan + RAAN_MARGIN;
    let minRaan = normalizedSatRaan - RAAN_MARGIN;

    if (normalizedSatRaan >= 360 - RAAN_MARGIN) {
      maxRaan -= 360;
    }
    if (normalizedSatRaan <= RAAN_MARGIN) {
      minRaan += 360;
    }

    return satData
      .filter((s) => CatalogSearch.matchesOrbit_(s, { now, normalizedSatRaan, raanMargin: RAAN_MARGIN, minRaan, maxRaan, minInclination, maxInclination, minPeriod, maxPeriod }))
      .map((s) => s.id);
  }

  private static matchesOrbit_(s: Satellite, b: OrbitBounds_): boolean {
    // Skip static objects
    if (s.isStatic()) {
      return false;
    }

    // Check inclination bounds
    if (s.inclination < b.minInclination || s.inclination > b.maxInclination) {
      return false;
    }

    // Check period bounds
    if (s.period < b.minPeriod || s.period > b.maxPeriod) {
      return false;
    }

    return CatalogSearch.raanInRange_(s.normalizeRaan(b.now), b);
  }

  private static raanInRange_(normalizedSearchRaan: number, b: OrbitBounds_): boolean {
    // Handle RAAN wraparound case
    if (b.normalizedSatRaan > 360 - b.raanMargin || b.normalizedSatRaan < b.raanMargin) {
      return normalizedSearchRaan > b.minRaan || normalizedSearchRaan < b.maxRaan;
    }

    // Check RAAN bounds (normal case)
    return !(normalizedSearchRaan < b.minRaan || normalizedSearchRaan > b.maxRaan);
  }

  /**
   * This method is used to find the reentry objects from the given satellite data.
   * It filters the satellite data based on the type of the object (PAYLOAD, ROCKET_BODY, DEBRIS) and the perigee value.
   * After filtering, it sorts the data in ascending order based on the perigee value.
   * It then returns the SCC numbers of the top 100 objects with the lowest perigee values.
   *
   * @param satData - An array of satellite objects.
   * @param numReturns - The number of objects to return. Defaults to 100.
   *
   * @returns An array of SCC numbers of the top 100 objects with the lowest perigee values.
   */
  static findReentry(satData: Satellite[], numReturns = 100): string[] {
    return this.findReentryObjects(satData, numReturns).map((sat) => sat.sccNum);
  }

  /** Ranked source objects; external identifiers need not exist or be unique. */
  static findReentryObjects(satData: Satellite[], numReturns = 100): Satellite[] {
    return satData
      .filter((sat) => sat.type === SpaceObjectType.PAYLOAD || sat.type === SpaceObjectType.ROCKET_BODY || sat.type === SpaceObjectType.DEBRIS)
      .filter((sat) => sat.perigee > 0)
      .sort((a, b) => a.perigee - b.perigee)
      .slice(0, numReturns);
  }

  /**
   * Filters the given array of satellite objects based on the provided regular expression.
   * Only the satellite objects with a name that matches the regular expression are returned.
   *
   * @param objData - An array of satellite objects to filter.
   * @param regex - The regular expression to match against the satellite object names.
   * @returns An array of satellite objects that match the provided regular expression.
   */
  static objectName(objData: BaseObject[], regex: RegExp): BaseObject[] {
    return objData.filter((sat) => typeof sat.name === 'string' && sat.name.match(regex));
  }

  /**
   * Filters the given array of Satellite by the 'shape' property.
   *
   * @static
   * @param {Satellite[]} satData - The array of Satellite to filter.
   * @param {string} text - The value to match against the 'shape' property of each Satellite.
   * @returns {Satellite[]} The filtered array of Satellite.
   */
  static shape(satData: Satellite[], text: string): Satellite[] {
    return this.byProp(satData, 'shape', text);
  }

  /**
   * Filters the given array of satellite data based on the provided object type.
   *
   * @param satData - An array of satellite objects to be filtered.
   * @param objType - The type of space object to filter the satellite data by.
   * @returns An array of satellite objects that match the provided object type.
   */
  static type(satData: Satellite[], objType: SpaceObjectType): Satellite[] {
    return satData.filter((sat) => sat.type === objType);
  }

  /**
   * Filters the satellite data based on the year.
   *
   * @static
   * @param {Satellite[]} satData - An array of satellite data objects.
   * @param {number} yr - The year to filter the satellite data by.
   * @returns {Satellite[]} An array of satellite data objects that were launched in the specified year.
   */
  static year(satData: Satellite[], yr: number): Satellite[] {
    return satData.filter((sat) => {
      // Synthetic JSC Vimpel elsets hold the Vimpel id where the designator year goes.
      if (isSyntheticVimpel(sat)) {
        return false;
      }
      const tleYear = sat?.tle1?.substring(9, 11) || '-1';

      return Number.parseInt(tleYear) === yr;
    });
  }

  /**
   * Filters the satellite data based on the year.
   *
   * This function filters the given satellite data array and returns only those satellites that were launched in the given year or less.
   * The function uses the Cospar value in tle1 property of the satellite data to determine the launch year of the satellite.
   *
   * @param satData - An array of Satellite instances representing the satellite data.
   * @param yr - The year to filter the satellite data by. Only satellites launched in this year or earlier will be included in the returned array.
   *
   * @returns An array of Satellite instances representing the satellites that were launched in the given year or earlier.
   */
  static yearOrLess(satData: Satellite[], yr: number) {
    return satData.filter((sat) => {
      if (sat.source === CatalogSource.VIMPEL) {
        return false;
      }

      const breakup = CatalogSearch.breakupVerdict_(sat, yr);

      if (breakup !== null) {
        return breakup;
      }

      return CatalogSearch.launchedByYear_(sat, yr);
    });
  }

  /** Two-digit launch year from the launch date, falling back to the TLE designator, or -1 when neither exists. */
  private static launchYearOf_(sat: Satellite): number {
    const launchDate = sat?.launchDate !== '' ? sat?.launchDate : null;

    return Number.parseInt(launchDate?.slice(2, 4) ?? sat?.tle1.slice(9, 11) ?? '-1');
  }

  /** True when the satellite's launch year (two digits) is at or before `yr`, with 57 to 99 read as 1957 to 1999. */
  private static launchedByYear_(sat: Satellite, yr: number): boolean {
    const launchYear = CatalogSearch.launchYearOf_(sat);

    if (yr >= 57 && yr < 100) {
      return launchYear <= yr && launchYear >= 57;
    }

    return launchYear <= yr || launchYear >= 57;
  }

  /**
   * Fragments of the three known breakups count as launched in the breakup year. Returns that
   * verdict, or null when the object is not a breakup fragment and the launch year applies.
   */
  private static breakupVerdict_(sat: Satellite, yr: number): boolean | null {
    const des = sat.intlDes;

    if (!des) {
      return null;
    }

    for (const breakup of BREAKUPS_) {
      if (breakup.designators.some((d) => des.includes(d)) && !breakup.parents.includes(des)) {
        return yr >= breakup.fromYear && yr < 57;
      }
    }

    return null;
  }

  /**
   * Filters the given array of Satellite by a specific property and value.
   *
   * @param {Satellite[]} satData - The array of Satellite to filter.
   * @param {string} prop - The property of Satellite to filter by.
   * @param {string} text - The value of the property to match for filtering.
   *
   * @returns {Satellite[]} The filtered array of Satellite where the specified property equals the given text.
   */
  private static byProp(satData: Satellite[], prop: string, text: string): Satellite[] {
    return satData.filter((sat) => sat[prop] === text);
  }
}
