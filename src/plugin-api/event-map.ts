/**
 * The events and their listener arguments, as the plugin API declares them. Owned by `src/plugin-api`: this is the map
 * the public `on`, `once`, `emit`, `emitAsync` and `unregister` are typed with. `PluginEventMap` is kept equal to the
 * host's own map by a compile-time check below, so a host event cannot change its arguments without this file changing.
 */

import type { CameraType } from '@app/engine/camera/camera-type';
import type { SolarBody } from '@app/engine/core/interfaces';
import type { AccountUserInfo } from '@app/engine/events/account-user';
import type { EngineEventMap, LineOverlayState, LoadingStatus } from '@app/engine/events/event-bus';
import { EventBusEvent, type PluginActionSubject } from '@app/engine/events/event-bus-events';
import type { EmptySkyClick, SkyObject } from '@app/engine/events/sky-object';
import type { PanTouchEvent, TapTouchEvent } from '@app/engine/input/input-manager/touch-input';
import type { MissileObject } from '@app/engine/objects/MissileObject';
import type { OemObject } from '@app/engine/objects/oem-object';
import type { StorageKey } from '@app/engine/persistence/storage-key';
import type { RmbMenuContext } from '@app/engine/plugins/core/plugin-capabilities';
import type { TextureStatus } from '@app/engine/rendering/texture-load-registry';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { BaseObject, Milliseconds, Satellite } from '@ootk/src/main';

export interface PluginEventMap {
  [EventBusEvent.update]: [number];
  [EventBusEvent.bottomMenuClick]: [string];
  [EventBusEvent.hideSideMenus]: [];
  [EventBusEvent.orbitManagerInit]: [];
  [EventBusEvent.orbitPathUpdated]: [number, Float32Array, [number, number, number], number | undefined, number | undefined, boolean];
  [EventBusEvent.drawManagerLoadScene]: [];
  [EventBusEvent.drawOptionalScenery]: [];
  [EventBusEvent.drawSceneryModels]: [];
  [EventBusEvent.drawOverlay]: [];
  [EventBusEvent.updateLoop]: [];
  [EventBusEvent.rmbMenuActions]: [string, number];
  [EventBusEvent.rightBtnMenuOpen]: [RmbMenuContext];
  [EventBusEvent.rightBtnMenuAdd]: [];
  [EventBusEvent.updateDateTime]: [Date];
  [EventBusEvent.calculateSimulationTime]: [Date];
  [EventBusEvent.selectedDateChange]: [Date];
  [EventBusEvent.propRateChanged]: [number];
  [EventBusEvent.uiManagerFinal]: [];
  [EventBusEvent.resetSensor]: [];
  [EventBusEvent.activeSensorsChanged]: [];
  [EventBusEvent.setSensor]: [DetailedSensor | string | null, number | null];
  [EventBusEvent.resize]: [];
  [EventBusEvent.altCanvasResize]: [];
  [EventBusEvent.endOfDraw]: [Milliseconds];
  [EventBusEvent.captureStart]: [];
  [EventBusEvent.captureEnd]: [];
  [EventBusEvent.onWatchlistUpdated]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.onWatchlistAdd]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.onWatchlistRemove]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.staticOffsetChange]: [number];
  [EventBusEvent.onLineAdded]: [LineOverlayState];
  [EventBusEvent.onLinesCleared]: [LineOverlayState];
  [EventBusEvent.sensorDotSelected]: [DetailedSensor];
  [EventBusEvent.canvasMouseDown]: [MouseEvent];
  [EventBusEvent.touchStart]: [TapTouchEvent | PanTouchEvent];
  [EventBusEvent.onCruncherMessage]: [];
  [EventBusEvent.onCruncherReady]: [];
  [EventBusEvent.onHelpMenuClick]: [];
  [EventBusEvent.helpMenuShown]: [string];
  [EventBusEvent.onKeepTrackReady]: [];
  [EventBusEvent.selectSatData]: [Satellite | MissileObject | BaseObject, number];
  [EventBusEvent.setSecondarySat]: [Satellite | null, number];
  [EventBusEvent.focusChanged]: [number, number];
  [EventBusEvent.planetSelected]: [SolarBody];
  [EventBusEvent.skyObjectClicked]: [SkyObject];
  [EventBusEvent.emptySkyClicked]: [EmptySkyClick];
  [EventBusEvent.earthCenteredForSelection]: [boolean];
  [EventBusEvent.earthLookApplied]: [];
  [EventBusEvent.selectionCleared]: [];
  [EventBusEvent.uiManagerInit]: [];
  [EventBusEvent.uiManagerOnReady]: [];
  [EventBusEvent.updateSelectBox]: [Satellite | MissileObject | OemObject];
  [EventBusEvent.ConeMeshUpdate]: [];
  [EventBusEvent.FrustumMeshUpdate]: [];
  [EventBusEvent.bottomMenuModeChange]: [];
  [EventBusEvent.saveSettings]: [];
  [EventBusEvent.remoteSettingsApplied]: [StorageKey[]]; // locally-changed keys from an account sync
  [EventBusEvent.filterChanged]: [];
  [EventBusEvent.loadSettings]: [];
  [EventBusEvent.KeyDown]: [string, string, boolean, boolean, boolean, boolean?]; // key, code, isRepeat, isShiftKey, isCtrlKey, isAltKey
  [EventBusEvent.KeyUp]: [string, string, boolean, boolean, boolean, boolean?]; // key, code, isRepeat, isShiftKey, isCtrlKey, isAltKey
  [EventBusEvent.KeyPress]: [string, string, boolean, boolean, boolean]; // key, code, isRepeat, isShiftKey, isCtrlKey
  [EventBusEvent.parseGetVariables]: [string[]]; // params
  [EventBusEvent.searchUpdated]: [string, number, number]; // search term, result count, search limit
  [EventBusEvent.layerUpdated]: [string]; // legend name
  [EventBusEvent.satInfoBoxAddListeners]: [];
  [EventBusEvent.satInfoBoxInit]: [];
  [EventBusEvent.satInfoBoxFinal]: [];
  [EventBusEvent.satInfoBoxShown]: [];
  [EventBusEvent.error]: [Error, string]; // error, function name
  [EventBusEvent.userAccountChange]: [AccountUserInfo | null]; // frozen { isSignedIn: true }, or null
  [EventBusEvent.userLogin]: [AccountUserInfo | null]; // frozen { isSignedIn: true }, or null
  [EventBusEvent.userLogout]: []; // no arguments
  [EventBusEvent.SceneReady]: []; // no arguments
  [EventBusEvent.highPerformanceRender]: [Milliseconds]; // delta time
  [EventBusEvent.soundMuteChanged]: [boolean]; // isMuted
  [EventBusEvent.renderCustomBackground]: [];
  [EventBusEvent.shouldSkipEarthDraw]: [];
  [EventBusEvent.shouldSkipSatelliteModels]: [];
  [EventBusEvent.shouldSkipTransparentObjects]: [];
  [EventBusEvent.screenshotComposite]: [CanvasRenderingContext2D, number, number];
  [EventBusEvent.screenshotShouldCropSquare]: [];
  [EventBusEvent.catalogReloaded]: [];
  [EventBusEvent.satellitesDeactivated]: [];
  [EventBusEvent.beforeFilterTLEDatabase]: [];
  [EventBusEvent.connectivityChange]: [boolean]; // isOnline
  [EventBusEvent.loginGateStateChange]: [boolean]; // isAuthenticated
  [EventBusEvent.colorSchemeChanged]: [{ readonly id: string; readonly name: string }]; // frozen scheme descriptor
  [EventBusEvent.urlUpdateRequested]: [boolean]; // isMaxData
  [EventBusEvent.scenarioBoundsChanged]: [];
  [EventBusEvent.scenarioUpdated]: [];
  [EventBusEvent.cameraTypeChanged]: [string]; // camera type name
  [EventBusEvent.viewportLayoutChanged]: [string]; // ViewportLayout value
  [EventBusEvent.onColorBufferReady]: [];
  [EventBusEvent.onFovPredictionReady]: [];
  [EventBusEvent.textureStatusChanged]: [TextureStatus];
  [EventBusEvent.settingsMenuRefresh]: [];
  [EventBusEvent.splashScreenHidden]: [];
  [EventBusEvent.loadingStatus]: [LoadingStatus];
  [EventBusEvent.colorSchemeLayerChange]: [string]; // scheme id
  [EventBusEvent.keyboardShortcutUsed]: [string, string]; // pluginId, key
  [EventBusEvent.pluginFormSubmitted]: [string]; // pluginId
  [EventBusEvent.pluginActionUsed]: [string, PluginActionSubject?]; // pluginId, what the action was about
  [EventBusEvent.commandPaletteAction]: [string]; // command id
  [EventBusEvent.performanceDowngrade]: [string]; // disabled feature name
  [EventBusEvent.celestialBodySelected]: [string]; // body name
  [EventBusEvent.languageChanged]: [string]; // language code
  [EventBusEvent.shareAction]: [string]; // 'copy' | 'native'
  [EventBusEvent.settingsChanged]: [string]; // control id
  [EventBusEvent.settingsUpdated]: [string, string[]]; // settings command group, changed keys
  [EventBusEvent.cameraModeActivated]: [string, CameraType]; // mode name, camera type it drives
  [EventBusEvent.cameraModeDeactivated]: [string, CameraType];
}

/** Compile-time check: the plugin map and the host map describe the same events and arguments. */
type Equal_<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : never;
export const PLUGIN_EVENT_MAP_MATCHES_HOST_: [Equal_<PluginEventMap, EngineEventMap>] = [true];
