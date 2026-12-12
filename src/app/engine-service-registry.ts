import type { CatalogManager } from './data/catalog-manager';
import type { GroupsManager } from './data/groups-manager';
import type { OrbitManager } from './rendering/orbit-manager';
import type { SensorManager } from './sensors/sensorManager';
import type { HoverManager } from './ui/hover-manager';
import type { UiManager } from './ui/ui-manager';

/**
 * Types the app services the engine looks up through ServiceLocator.
 * This file is type-only and sits under src/, so every tsconfig that includes
 * src/**\/*.ts (build, library, test) sees the augmentation without an import.
 */
declare module '../engine/core/service-locator' {
  interface EngineServiceRegistry {
    CatalogManager: CatalogManager;
    GroupsManager: GroupsManager;
    HoverManager: HoverManager;
    OrbitManager: OrbitManager;
    SensorManager: SensorManager;
    UiManager: UiManager;
  }
}
