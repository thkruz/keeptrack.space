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
    // KeepTrack Pro graphics. A localhost page asks a local tile server unless the hosted one is named here.
    EarthAtmosphere: { enabled: true, hq: { cloudTilesUrl: 'https://tiles.keeptrack.space/clouds/8k-d0564415b618/' } },
    TiledEarth: { enabled: true, baseUrl: 'https://tiles.keeptrack.space/v1/' },
    GraphicsSettingsPlugin: { enabled: true },
  },
  isStrictPluginList: true,
  noCatalogOnLoad: true,
  isDisablePropagationWorkers: true,
  isDisableSensors: true,
  isDisableLaunchSites: true,
  isDisableDeepSpaceProbes: true,
  isDisableAsciiCatalog: true,
  isDrawSun: true,
  isDrawMilkyWay: true,
  // The aurora has no daylight or ground check: from the pad it shows as a green beam on the northern horizon.
  isDrawAurora: false,
  // The eye of the game is on a sunlit rocket. Adapting to the black sky behind it makes the rocket glow.
  autoExposure: false,
  // 'always' keeps the stars visible in sunlight; 'real' leaves space nearly black, as a camera sees it. To compare them
  // in one build, open the game with ?ks-stars=always or ?ks-stars=real.
  kruczekSpaceStars: 'always',
  isAutoStart: true,
  // Where Craftworks may be opened from and talk to the game; the first one is opened. The localhost ones only count
  // when the game runs on localhost. Craftworks has no public address yet: add its https one here when it does.
  kruczekSpaceCraftworks: ['http://127.0.0.1:5173/', 'http://localhost:5173/', 'http://127.0.0.1:5587/'],
};

// Expose these to the console
window.settingsOverride = settingsOverride;
