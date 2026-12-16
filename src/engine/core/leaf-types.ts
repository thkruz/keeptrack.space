/**
 * Small enums and types the engine reads but the app owns the data for.
 * Old app paths re-export these (removal planned in P22).
 */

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

export interface DensityBin {
  minAltitude: number;
  maxAltitude: number;
  count: number;
  density: number; // spatial density (objects per km³)
}

/**
 * Controls how plugin icons behave when internet is unavailable.
 */
export enum OfflineIconBehavior {
  /** Grey out the icon; not clickable */
  DISABLE = 'disable',
  /** Completely hide the icon from the bottom menu */
  HIDE = 'hide',
}

export enum SatLabelMode {
  OFF = 0,
  FOV_ONLY = 1,
  ALL = 2,
}

/** DOM ids of the bottom menu tabs (shared by BottomMenu and BasePlugin). */
export const BOTTOM_MENU_IDS = {
  catalogMenuId: 'menu-filter-catalog',
  sensorsMenuId: 'menu-filter-sensors',
  eventsMenuId: 'menu-filter-events',
  createMenuId: 'menu-filter-create',
  analysisMenuId: 'menu-filter-analysis',
  conjunctionsMenuId: 'menu-filter-conjunctions',
  displayMenuId: 'menu-filter-display',
  toolsMenuId: 'menu-filter-tools',
  settingsMenuId: 'menu-filter-settings',
  experimentalMenuId: 'menu-filter-experimental',
} as const;
