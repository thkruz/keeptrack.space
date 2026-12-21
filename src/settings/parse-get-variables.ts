import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { EarthDayTextureQuality, EarthNightTextureQuality, EarthTextureStyle } from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { GetVariables } from './getVariables';
import { darkClouds } from './presets/darkClouds';
import { SettingsPresets } from './presets/presets';
import { starTalk } from './presets/startalk';
import { stemEnvironment } from './presets/stem';
import type { SettingsManager } from './settings';

const PRESET_LOADERS = new Map<string, (settingsManager: SettingsManager) => void>([
  ['ops-center', (settingsManager) => SettingsPresets.loadPresetOpsCenter(settingsManager)],
  ['education', (settingsManager) => SettingsPresets.loadPresetEducation(settingsManager)],
  ['outreach', (settingsManager) => SettingsPresets.loadPresetOutreach(settingsManager)],
  ['debris', (settingsManager) => SettingsPresets.loadPresetDebris(settingsManager)],
  ['dark-clouds', (settingsManager) => darkClouds(settingsManager)],
  ['startalk', (settingsManager) => starTalk(settingsManager)],
  ['stem', (settingsManager) => stemEnvironment(settingsManager)],
  ['million-year', (settingsManager) => SettingsPresets.loadPresetMillionYear(settingsManager)],
  ['million-year2', (settingsManager) => SettingsPresets.loadPresetMillionYear2(settingsManager)],
  ['facsat2', (settingsManager) => SettingsPresets.loadPresetFacSat2(settingsManager)],
  ['altitudes', (settingsManager) => SettingsPresets.loadPresetAltitudes_(settingsManager)],
  ['starlink', (settingsManager) => SettingsPresets.loadPresetStarlink(settingsManager)],
]);

const GET_VARIABLE_HANDLERS = new Map<string, (val: string, settingsManager: SettingsManager) => void>([
  [
    'preset',
    (val, settingsManager) => {
      PRESET_LOADERS.get(val)?.(settingsManager);
    },
  ],
  [
    'jsc',
    (val, settingsManager) => {
      settingsManager.isEnableJscCatalog = val === 'true';
    },
  ],
  [
    'debug',
    (_val, settingsManager) => {
      settingsManager.plugins.DebugMenuPlugin = { enabled: true };
    },
  ],
  [
    'nomarkers',
    (_val, settingsManager) => {
      settingsManager.maxFieldOfViewMarkers = 1;
    },
  ],
  [
    'noorbits',
    (_val, settingsManager) => {
      settingsManager.isDrawOrbits = false;
    },
  ],
  [
    'searchLimit',
    (val, settingsManager) => {
      if (parseInt(val) > 0) {
        settingsManager.searchLimit = parseInt(val);
      } else {
        ServiceLocator.getUiManager().toast(t7e('urlManager.invalidSearchLimit').replace('{val}', val), ToastMsgType.error);
      }
    },
  ],
  [
    'console',
    (_val, settingsManager) => {
      settingsManager.isEnableConsole = true;
    },
  ],
  [
    'godrays',
    (val, settingsManager) => {
      settingsManager.godraysSamples = GetVariables.godrays(val);
    },
  ],
  [
    'lowperf',
    (val, settingsManager) => {
      if (val === '0') {
        return;
      }
      settingsManager.isShowSplashScreen = false;
      settingsManager.isDrawMilkyWay = false;
      settingsManager.isDrawLess = true;
      settingsManager.noMeshManager = true;
      settingsManager.maxFieldOfViewMarkers = 1;
      settingsManager.earthDayTextureQuality = '512' as EarthDayTextureQuality;
      settingsManager.earthNightTextureQuality = '512' as EarthNightTextureQuality;
    },
  ],
  [
    'hires',
    (_val, settingsManager) => {
      settingsManager.earthNumLatSegs = 128;
      settingsManager.earthNumLonSegs = 128;
    },
  ],
  [
    'nostars',
    (_val, settingsManager) => {
      settingsManager.isDisableStars = true;
      settingsManager.isDrawMilkyWay = false;
    },
  ],
  [
    'syncpick',
    (_val, settingsManager) => {
      settingsManager.isAsyncHoverPickEnabled = false;
    },
  ],
  [
    'nocatalog',
    (_val, settingsManager) => {
      settingsManager.noCatalogOnLoad = true;
    },
  ],
  [
    'draw-less',
    (_val, settingsManager) => {
      settingsManager.isDrawMilkyWay = false;
      settingsManager.isDrawLess = true;
      settingsManager.noMeshManager = true;
    },
  ],
  [
    'draw-more',
    (_val, settingsManager) => {
      settingsManager.isDrawLess = false;
      settingsManager.noMeshManager = false;
      settingsManager.isDrawMilkyWay = true;
    },
  ],
  [
    'hires-milky-way',
    (_val, settingsManager) => {
      settingsManager.hiresMilkWay = true;
    },
  ],
  [
    'political',
    (_val, settingsManager) => {
      settingsManager.earthTextureStyle = EarthTextureStyle.FLAT;
    },
  ],
  [
    'offline',
    (_val, settingsManager) => {
      settingsManager.offlineMode = true;
      settingsManager.dataSources.tle = '/tle/tle.json';
      settingsManager.dataSources.vimpel = '/tle/vimpel.json';
    },
  ],
  [
    'notmtoast',
    (_val, settingsManager) => {
      settingsManager.isDisableTimeMachineToasts = true;
    },
  ],
  [
    'cpo',
    (_val, settingsManager) => {
      settingsManager.copyrightOveride = true;
    },
  ],
  [
    'logo',
    (_val, settingsManager) => {
      settingsManager.isShowPrimaryLogo = true;
    },
  ],
  [
    'noPropRate',
    (_val, settingsManager) => {
      settingsManager.isAlwaysHidePropRate = true;
    },
  ],
  [
    'apiKey',
    (val, settingsManager) => {
      settingsManager.apiKey = val;
    },
  ],
  [
    'supplement-data',
    (_val, settingsManager) => {
      settingsManager.dataSources.isSupplementExternal = true;
    },
  ],
  [
    'latest-sats',
    (val, settingsManager) => {
      settingsManager.dataSources.tle = `https://api.keeptrack.space/v4/sats/latest/${val}`;
      settingsManager.isEnableJscCatalog = false;
    },
  ],
  [
    'CATNR',
    (val, settingsManager) => {
      settingsManager.dataSources.externalTLEs = `https://celestrak.org/NORAD/elements/gp.php?CATNR=${val}&FORMAT=3LE`;
      settingsManager.dataSources.externalTLEsOnly = true;
    },
  ],
  [
    'NAME',
    (val, settingsManager) => {
      settingsManager.dataSources.externalTLEs = `https://celestrak.org/NORAD/elements/gp.php?NAME=${val}&FORMAT=3LE`;
      settingsManager.dataSources.externalTLEsOnly = true;
    },
  ],
  [
    'INTDES',
    (val, settingsManager) => {
      settingsManager.dataSources.externalTLEs = `https://celestrak.org/NORAD/elements/gp.php?INTDES=${val}&FORMAT=3LE`;
      settingsManager.dataSources.externalTLEsOnly = true;
    },
  ],
  [
    'GROUP',
    (val, settingsManager) => {
      settingsManager.dataSources.externalTLEs = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${val}&FORMAT=3LE`;
      settingsManager.dataSources.externalTLEsOnly = true;
    },
  ],
  [
    'SPECIAL',
    (val, settingsManager) => {
      settingsManager.dataSources.externalTLEs = `https://celestrak.org/NORAD/elements/gp.php?SPECIAL=${val}&FORMAT=3LE`;
      settingsManager.dataSources.externalTLEsOnly = true;
    },
  ],
]);

export const parseGetVariables = (params: string[], settingsManager: SettingsManager): void => {
  for (const param of params) {
    const key = param.split('=')[0];
    const val = param.split('=')[1];

    const handler = GET_VARIABLE_HANDLERS.get(key);

    if (typeof handler === 'function') {
      handler(val, settingsManager);
    }
  }
};
