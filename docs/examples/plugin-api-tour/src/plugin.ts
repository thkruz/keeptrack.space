/**
 * API Tour: an example community plugin that uses the main entry and every supported subpath.
 *
 * - reads the catalog view (`getCatalog`) and handles `PluginApiUnavailableError` when the catalog is not loaded
 * - subscribes to an event through its scope (`this.scope_.on`)
 * - adds a bottom icon and side menu (the base class registers them through the UI service)
 * - calls two validated commands (`setTimeRate`, `setCameraZoom`)
 * - starts a worker from a blob script with `startPluginWorker` and posts one message
 * - releases everything in `onDestroy` through the scope; the worker handle and blob URL are released by hand
 *
 * Imports only `@keeptrack/plugin-api` (root and subpaths) and `ootk`. A real plugin would not need all of
 * these subpaths; each import below is here to show where the symbol lives.
 */
import {
  type IBottomIconConfig,
  type ISideMenuConfig,
  EventBusEvent,
  KeepTrackPlugin,
  MenuMode,
  PluginApiUnavailableError,
  PLUGIN_API_VERSION,
  type PluginWorker,
  getCatalog,
  getCommunityCapability,
  html,
  setCameraZoom,
  setTimeRate,
  startPluginWorker,
  toast,
  ToastMsgType,
} from '@keeptrack/plugin-api';
import { SatMath } from '@keeptrack/plugin-api/analysis';
import { CatalogSearch } from '@keeptrack/plugin-api/catalog';
import { LineColors } from '@keeptrack/plugin-api/rendering';
import type { AccountKvEntry } from '@keeptrack/plugin-api/storage';
import icon from './icon.png';

/** What the plugin remembers about the last thing it did. Typed with the storage subpath's record type only to show the import. */
export type TourNote = Pick<AccountKvEntry, 'v'>;

/** The worker doubles the number it receives. In a real plugin this would be a bundled file; here it is a blob. */
export const WORKER_SCRIPT = "self.onmessage = (e) => { self.postMessage({ doubled: e.data.n * 2 }); }; self.postMessage('ready');";

export interface TourState {
  catalogSize: number | null;
  selections: number;
  workerReply: number | null;
  unavailable: boolean;
}

export class ApiTour extends KeepTrackPlugin {
  readonly id = 'ApiTour';
  dependencies_ = [];

  /** Observable state, read by the unit test and the browser check. */
  readonly state: TourState = { catalogSize: null, selections: 0, workerReply: null, unavailable: false };

  private worker_: PluginWorker<{ n: number }, { doubled: number }> | null = null;
  private blobUrl_: string | null = null;

  /** The API version this plugin was written against and the one the host reports. */
  readonly apiVersion = PLUGIN_API_VERSION;

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'api-tour-bottom-icon',
      label: 'API tour',
      image: icon,
      menuMode: [MenuMode.ANALYSIS, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'api-tour-menu',
      title: 'API tour',
      html: html`<div class="row"><p id="api-tour-status">Not run yet.</p></div>`,
      dragOptions: { isDraggable: true },
    };
  }

  addJs(): void {
    super.addJs();

    // An event handler registered through the scope is removed when the plugin is destroyed.
    this.scope_.on(EventBusEvent.selectSatData, () => {
      this.state.selections++;
    });

    // A community plugin offers a capability under its own id and a slash. Another plugin reads it with
    // getCommunityCapability('ApiTour/stats'); it is withdrawn when this plugin is destroyed.
    this.scope_.provideCapability('ApiTour/stats', { selections: (): number => this.state.selections });
  }

  /** What another plugin sees when it reads this plugin's capability. */
  static readStats(): number | undefined {
    return getCommunityCapability<{ selections(): number }>('ApiTour/stats')?.selections();
  }

  /** Runs the whole tour once. Safe to call before the catalog exists: that case is reported, not thrown. */
  run(): TourState {
    this.readCatalog_();
    this.runCommands_();
    this.startWorker_();

    return this.state;
  }

  /** Runs when the bottom icon is clicked. */
  bottomIconCallback = (): void => {
    this.run();
  };

  private readCatalog_(): void {
    try {
      this.state.catalogSize = getCatalog().objectCache.length;
      this.state.unavailable = false;
    } catch (e) {
      if (!(e instanceof PluginApiUnavailableError)) {
        throw e;
      }
      this.state.catalogSize = null;
      this.state.unavailable = true;
    }
    // Values from the other subpaths, referenced so the example imports resolve against the declarations.
    void [SatMath, CatalogSearch, LineColors];
  }

  private runCommands_(): void {
    try {
      setTimeRate(1);
      setCameraZoom(0.5);
    } catch (e) {
      if (!(e instanceof PluginApiUnavailableError)) {
        throw e;
      }
      this.state.unavailable = true;
    }
    toast('API tour ran', ToastMsgType.normal);
  }

  private startWorker_(): void {
    if (this.worker_) {
      return;
    }
    this.blobUrl_ = URL.createObjectURL(new Blob([WORKER_SCRIPT], { type: 'text/javascript' }));
    this.worker_ = startPluginWorker<{ n: number }, { doubled: number }>(this.scope_, new URL(this.blobUrl_));
    this.scope_.track(
      this.worker_.onMessage((m) => {
        this.state.workerReply = m.doubled;
      }),
    );
    this.worker_.post({ n: 21 });
  }

  /** Release what the scope does not own. The scope itself is disposed by the host right after this returns. */
  protected onDestroy(): void {
    this.worker_?.terminate();
    this.worker_ = null;
    if (this.blobUrl_) {
      URL.revokeObjectURL(this.blobUrl_);
      this.blobUrl_ = null;
    }
  }
}
