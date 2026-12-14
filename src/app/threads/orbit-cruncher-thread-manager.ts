import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { WebWorkerThreadManager } from '@app/engine/threads/web-worker-thread';
import { OrbitCruncherInMsgs, OrbitCruncherMsgType, OrbitCruncherOutMsgPoints, OrbitDrawTypes } from '@app/webworker/orbit-cruncher-messages';
import { Degrees, Kilometers } from '@ootk/src/main';

/** Eclipse-dimming inputs forwarded with a satellite orbit request. */
export interface OrbitEclipseParams {
  sunEci: [number, number, number];
  isDrawOrbitEclipse: boolean;
  orbitEclipseAlpha: number;
}

export class OrbitCruncherThreadManager extends WebWorkerThreadManager {
  readonly WEB_WORKER_CODE: string = 'js/orbitCruncher.js';

  /**
   * Orbit lines are a non-critical overlay, so this worker must never gate boot.
   * If it stalls (a wedged worker fetch, a browser extension hooking Worker, a
   * stale cache the reload couldn't clear), the boot watchdog drops it and the
   * app boots without orbit lines instead of hanging at "Building 3D Models…".
   */
  override get isEssential(): boolean {
    return false;
  }

  private currentSeqNum_ = 0;

  // ─── Typed Send Methods ─────────────────────────────────────────────

  sendInit(objData: string, numSegs: number, orbitFadeFactor?: number, numberOfOrbitsToDraw?: number): void {
    this.currentSeqNum_++;
    this.postMessage({
      typ: OrbitCruncherMsgType.INIT,
      objData,
      numSegs,
      orbitFadeFactor,
      numberOfOrbitsToDraw,
      seqNum: this.currentSeqNum_,
    });
  }

  sendSatelliteUpdate(id: number, simulationTime: number, isEcfOutput: boolean, isPolarViewEcf?: boolean, tle1?: string, tle2?: string, eclipse?: OrbitEclipseParams): void {
    this.postMessage({
      typ: OrbitCruncherMsgType.SATELLITE_UPDATE,
      id,
      simulationTime,
      isEcfOutput,
      isPolarViewEcf,
      tle1,
      tle2,
      seqNum: this.currentSeqNum_,
      sunEci: eclipse?.sunEci,
      isDrawOrbitEclipse: eclipse?.isDrawOrbitEclipse,
      orbitEclipseAlpha: eclipse?.orbitEclipseAlpha,
    });
  }

  /** Replace the worker's satrecs for many objects with one message; no orbit is computed until one is requested. */
  sendSatelliteTleBatch(ids: number[], tle1s: string[], tle2s: string[]): void {
    this.postMessage({
      typ: OrbitCruncherMsgType.SATELLITE_TLE_BATCH,
      ids,
      tle1s,
      tle2s,
      seqNum: this.currentSeqNum_,
    });
  }

  sendMissileUpdate(
    id: number,
    simulationTime: number,
    isEcfOutput: boolean,
    isPolarViewEcf?: boolean,
    trajectory?: { latList?: Degrees[]; lonList?: Degrees[]; altList?: Kilometers[]; startTime?: number }
  ): void {
    this.postMessage({
      typ: OrbitCruncherMsgType.MISSILE_UPDATE,
      id,
      simulationTime,
      isEcfOutput,
      isPolarViewEcf,
      latList: trajectory?.latList,
      lonList: trajectory?.lonList,
      altList: trajectory?.altList,
      startTime: trajectory?.startTime,
      seqNum: this.currentSeqNum_,
    });
  }

  sendChangeOrbitType(orbitType: OrbitDrawTypes): void {
    this.postMessage({
      typ: OrbitCruncherMsgType.CHANGE_ORBIT_TYPE,
      orbitType,
    });
  }

  sendSettingsUpdate(numberOfOrbitsToDraw: number, orbitFadeFactor?: number): void {
    this.postMessage({
      typ: OrbitCruncherMsgType.SETTINGS_UPDATE,
      numberOfOrbitsToDraw,
      orbitFadeFactor,
    });
  }

  // ─── Incoming Message Handler ───────────────────────────────────────

  protected onMessage(m: MessageEvent) {
    // Handle 'ready' string from base class pattern
    if (m.data === 'ready') {
      this.isReady_ = true;

      return;
    }

    const data = m.data as OrbitCruncherOutMsgPoints;

    if (data?.typ !== OrbitCruncherMsgType.RESPONSE_DATA) {
      return;
    }

    // Discard stale responses from before the last catalog swap.
    if (typeof data.seqNum === 'number' && data.seqNum < this.currentSeqNum_) {
      return;
    }

    this.handleResponseData_(data);
  }

  postMessage(message: OrbitCruncherInMsgs) {
    if (this.worker_) {
      this.worker_.postMessage(message);
    }
  }

  private handleResponseData_(data: OrbitCruncherOutMsgPoints) {
    const satId = data.satId;
    const orbitManager = ServiceLocator.getOrbitManager();
    const cachedOrbitData = orbitManager.orbitCache.get(satId);
    let pointsOut: Float32Array;

    if (!cachedOrbitData) {
      pointsOut = new Float32Array(data.pointsOut);

      orbitManager.orbitCache.set(satId, pointsOut);
    } else {
      cachedOrbitData.set(data.pointsOut);
      pointsOut = cachedOrbitData;
    }

    // The points are anchor-relative (float64 rebase in the worker); the renderer
    // re-adds this anchor per frame via a float64-computed uniform.
    orbitManager.setOrbitAnchor(satId, data.anchor ?? [0, 0, 0]);

    const gl = ServiceLocator.getRenderer().gl;

    gl.bindBuffer(gl.ARRAY_BUFFER, orbitManager.getGlBuffer(satId) ?? null);
    gl.bufferData(gl.ARRAY_BUFFER, pointsOut, gl.DYNAMIC_DRAW);

    orbitManager.inProgress_[satId] = false;

    EventBus.getInstance().emit(EventBusEvent.orbitPathUpdated, satId, pointsOut, data.anchor ?? [0, 0, 0], data.sampleJd0, data.sampleStepMin, data.isEcf === true);
  }
}
