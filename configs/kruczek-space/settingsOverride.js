/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * @Copyright (C) 2026 Kruczek Labs LLC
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

/*
/*
 * Kruczek Space build: one plugin, no satellite catalog. isStrictPluginList turns off every plugin that is not listed.
 */
const settingsOverride = {
  plugins: {
    KruczekSpacePlugin: { enabled: true },
  },
  isStrictPluginList: true,
  noCatalogOnLoad: true,
  isDisablePropagationWorkers: true,
  isDisableSensors: true,
  isDisableLaunchSites: true,
  isDisableAsciiCatalog: true,
  isDrawSun: true,
  isDrawMilkyWay: true,
  // The aurora has no daylight or ground check: from the pad it shows as a green beam on the northern horizon.
  isDrawAurora: false,
  isAutoStart: true,
};

// Expose these to the console
window.settingsOverride = settingsOverride;
