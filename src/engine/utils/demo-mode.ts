import { settingsManager } from '@app/engine/core/engine-settings';
import { Milliseconds, Satellite } from '@ootk/src/main';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
export class DemoManager {
  private static instance: DemoManager;
  private readonly UPDATE_INTERVAL_ = <Milliseconds>3000;
  private readonly IS_RANDOM_ = true;
  private lastTime_ = <Milliseconds>0;
  satellite = 0;

  private constructor() {
    // Singleton
  }

  static getInstance(): DemoManager {
    if (!DemoManager.instance) {
      DemoManager.instance = new DemoManager();
    }

    return DemoManager.instance;
  }

  init() {
    EventBus.getInstance().on(EventBusEvent.endOfDraw, () => this.update());
  }

  update(): void {
    if (!settingsManager.isDemoModeOn || !ServiceLocator.getSensorManager()?.isSensorSelected()) {
      return;
    }

    const realTime = <Milliseconds>Date.now();

    if (realTime - this.lastTime_ < this.UPDATE_INTERVAL_) {
      return;
    }

    this.lastTime_ = realTime;
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    // Filter up front so the pick is bounded even when nothing qualifies
    const candidates = ServiceLocator.getCatalogManager().objectCache.filter((obj) => {
      if (!obj.isSatellite() || !obj.active) {
        return false;
      }
      const sat = obj as Satellite;

      return !(
        colorSchemeManagerInstance.isOperationalPayloadOff(sat) ||
        colorSchemeManagerInstance.isNonOperationalPayloadOff(sat) ||
        colorSchemeManagerInstance.isRocketBodyOff(sat) ||
        colorSchemeManagerInstance.isDebrisOff(sat) ||
        colorSchemeManagerInstance.isInViewOff(sat)
      );
    });

    if (candidates.length === 0) {
      return;
    }

    const next = this.IS_RANDOM_ ? candidates[Math.floor(Math.random() * candidates.length)] : (candidates.find((sat) => sat.id >= this.satellite) ?? candidates[0]);

    ServiceLocator.getHoverManager().setHoverId(next.id);
    ServiceLocator.getOrbitManager().setSelectOrbit(next.id);
    this.satellite = next.id + 1;
  }
}
