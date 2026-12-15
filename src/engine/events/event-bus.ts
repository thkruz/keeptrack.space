import type { MissileObject } from '@app/engine/objects/MissileObject';
import type { OemObject } from '@app/engine/objects/oem-object';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { BaseObject, Milliseconds, Satellite } from '@ootk/src/main';
import type { User } from '@supabase/supabase-js';
import type { CameraType } from '../camera/camera-type';
import type { SolarBody } from '../core/interfaces';
import type { PanTouchEvent, TapTouchEvent } from '../input/input-manager/touch-input';
import type { StorageKey } from '../persistence/storage-key';
import type { RmbMenuContext } from '../plugins/core/plugin-capabilities';
import type { LineManager } from '../rendering/line-manager';
import type { TextureStatus } from '../rendering/texture-load-registry';
import { errorManagerInstance } from '../utils/errorManager';
import { EventBusEvent, PluginActionSubject } from './event-bus-events';

/** Engine boot steps the splash screen can announce; the app maps each to its own text. */
export type LoadingStatus = 'painting' | 'models';

export interface EngineEventMap {
  [EventBusEvent.update]: [number];
  [EventBusEvent.bottomMenuClick]: [string];
  [EventBusEvent.hideSideMenus]: [];
  [EventBusEvent.orbitManagerInit]: [];
  [EventBusEvent.orbitPathUpdated]: [number, Float32Array, [number, number, number], number | undefined, number | undefined, boolean];
  [EventBusEvent.drawManagerLoadScene]: [];
  [EventBusEvent.drawOptionalScenery]: [];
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
  [EventBusEvent.setSensor]: [DetailedSensor | string | null, number | null];
  [EventBusEvent.changeSensorMarkers]: [string];
  [EventBusEvent.resize]: [];
  [EventBusEvent.altCanvasResize]: [];
  [EventBusEvent.endOfDraw]: [Milliseconds];
  [EventBusEvent.captureStart]: [];
  [EventBusEvent.captureEnd]: [];
  [EventBusEvent.onWatchlistUpdated]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.onWatchlistAdd]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.onWatchlistRemove]: [{ id: number; inView: boolean }[]];
  [EventBusEvent.staticOffsetChange]: [number];
  [EventBusEvent.onLineAdded]: [LineManager];
  [EventBusEvent.onLinesCleared]: [LineManager];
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
  [EventBusEvent.userAccountChange]: [User | null]; // user
  [EventBusEvent.userLogin]: [User | null]; // user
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
  [EventBusEvent.beforeFilterTLEDatabase]: [];
  [EventBusEvent.connectivityChange]: [boolean]; // isOnline
  [EventBusEvent.loginGateStateChange]: [boolean]; // isAuthenticated
  [EventBusEvent.colorSchemeChanged]: [unknown]; // scheme instance
  [EventBusEvent.urlUpdateRequested]: [boolean]; // isMaxData
  [EventBusEvent.scenarioBoundsChanged]: [unknown]; // ScenarioData
  [EventBusEvent.scenarioUpdated]: [unknown]; // ScenarioData
  [EventBusEvent.cameraTypeChanged]: [string]; // camera type name
  [EventBusEvent.viewportLayoutChanged]: [string]; // ViewportLayout value
  [EventBusEvent.onColorBufferReady]: [];
  [EventBusEvent.onFovPredictionReady]: [];
  [EventBusEvent.textureStatusChanged]: [TextureStatus];
  [EventBusEvent.settingsMenuRefresh]: [];
  [EventBusEvent.userPreferencesApplied]: [];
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

export interface EventBusRegisterParams<T extends EventBusEvent> {
  event: T;
  cb: (...args: EngineEventMap[T]) => void;
}

export class EventBus {
  private static instance_: EventBus;

  static getInstance(): EventBus {
    if (!EventBus.instance_) {
      EventBus.instance_ = new EventBus();
    }

    return EventBus.instance_;
  }

  events = {
    altCanvasResize: [] as EventBusRegisterParams<EventBusEvent.altCanvasResize>[],
  } as {
    [K in EventBusEvent]: EventBusRegisterParams<K>[];
  };

  methods = {
    altCanvasResize: (): boolean => this.events.altCanvasResize.some((cb) => cb.cb()),
    renderCustomBackground: (): boolean => (this.events[EventBusEvent.renderCustomBackground] || []).some((cb) => cb.cb()),
    shouldSkipEarthDraw: (): boolean => (this.events[EventBusEvent.shouldSkipEarthDraw] || []).some((cb) => cb.cb()),
    shouldSkipSatelliteModels: (): boolean => (this.events[EventBusEvent.shouldSkipSatelliteModels] || []).some((cb) => cb.cb()),
    shouldSkipTransparentObjects: (): boolean => (this.events[EventBusEvent.shouldSkipTransparentObjects] || []).some((cb) => cb.cb()),
    screenshotShouldCropSquare: (): boolean => (this.events[EventBusEvent.screenshotShouldCropSquare] || []).some((cb) => cb.cb()),
  };

  emit<T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]) {
    this.verifyEvent_(event);

    const listeners = <EventBusRegisterParams<T>[]>this.events[event];

    // Hot path: this runs for every per-frame emit (update, updateLoop, endOfDraw, ...).
    // Branch on arity so the common 0/1-arg emits call the listener directly, avoiding the
    // per-listener arguments array + spread that forEach(cb => cb.cb(...args)) allocates.
    // for-of yields only in-range elements, so a once() listener that splices itself out
    // mid-emit stays crash-safe (same as the previous forEach).
    // Each call is isolated: a throwing listener is reported and the remaining listeners still
    // run (one bad listener used to skip every later one, e.g. settings-sync updates).
    switch (args.length) {
      case 0:
        for (const listener of listeners) {
          try {
            (listener.cb as (...a: unknown[]) => void)();
          } catch (e) {
            this.reportListenerError_(event, listener, e);
          }
        }
        break;
      case 1:
        for (const listener of listeners) {
          try {
            (listener.cb as (a: unknown) => void)(args[0]);
          } catch (e) {
            this.reportListenerError_(event, listener, e);
          }
        }
        break;
      default:
        for (const listener of listeners) {
          try {
            listener.cb(...args);
          } catch (e) {
            this.reportListenerError_(event, listener, e);
          }
        }
    }
  }

  /** Listener registrations that already reported a throw, so a per-frame failure logs once. */
  private readonly reportedListeners_ = new WeakSet<object>();

  /**
   * Reports a listener's throw through the error manager once per listener registration (one
   * registration = one listener on one event); later throws of the same listener are dropped so a
   * per-frame event cannot flood the log.
   */
  private reportListenerError_(event: EventBusEvent, listener: object, e: unknown): void {
    if (this.reportedListeners_.has(listener)) {
      return;
    }
    this.reportedListeners_.add(listener);
    errorManagerInstance.error(e instanceof Error ? e : new Error(String(e)), `EventBus.emit(${event})`);
  }

  async emitAsync<T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): Promise<void> {
    this.verifyEvent_(event);

    // Wrap each invocation in Promise.resolve().then(...) so a synchronous throw
    // in one listener turns into a rejected promise rather than bailing out of
    // the .map() before the remaining listeners are scheduled. Fail-fast still
    // applies: the first rejection rejects emitAsync, but every listener gets
    // a chance to run.
    await Promise.all((<EventBusRegisterParams<T>[]>this.events[event]).map((cb: EventBusRegisterParams<T>) => Promise.resolve().then(() => cb.cb(...args))));
  }

  /**
   * Registers a callback function for a specific event.
   * @param {EventBusEvent} params.event - The name of the event to register the callback for.
   * @param {string} params.cbName - The name of the callback function.
   * @param params.cb - The callback function to register.
   * @throws An error if the event is invalid.
   */
  on<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void) {
    this.verifyEvent_(event);

    // Add the callback
    this.events[event].push({
      cb,
      event: <T>(<unknown>null),
    });
  }

  /** If the callback does not exist, create it */
  private verifyEvent_(event: EventBusEvent) {
    if (typeof this.events[event] === 'undefined') {
      this.events[event] = [];
    }
  }

  /**
   * Registers a callback function for a specific event that will be called only once.
   * @param {EventBusEvent} params.event - The name of the event to register the callback for.
   * @param {string} params.cbName - The name of the callback function.
   * @param params.cb - The callback function to register.
   */
  once<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void) {
    this.verifyEvent_(event);
    let isFired = false;
    const wrapper = (...args: EngineEventMap[T]) => {
      if (isFired) {
        return;
      }
      isFired = true;
      /*
       * Unregister the wrapper itself (not the original cb, which was never registered) and defer it
       * past the current emit loop so splicing does not skip the next listener.
       */
      queueMicrotask(() => {
        if (this.events[event]?.some((listener) => listener.cb === wrapper)) {
          this.unregister(event, wrapper);
        }
      });
      cb(...args);
    };

    this.events[event].push({
      cb: wrapper,
      event: <T>(<unknown>null),
    });
  }

  unregister<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void) {
    for (let i = 0; i < this.events[event].length; i++) {
      if (this.events[event][i].cb === cb) {
        this.events[event].splice(i, 1);

        return;
      }
    }
    // If we got this far, it means we couldn't find the callback
    errorManagerInstance.log(`Callback for event ${event} was not found in unregister.`);
  }

  /**
   * Unregisters all events in the event bus. Used for testing.
   */
  unregisterAllEvents() {
    for (const event of Object.values(EventBusEvent)) {
      this.events[event] = [];
    }
  }

  init() {
    // Unused for now
  }
}
