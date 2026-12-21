import { FLAG_ATLAS_PATH, type FlagSource, flagAtlasRect, resolveFlagKey } from '@app/app/data/catalogs/flag-resolver';
import { ModelResolver } from '@app/app/rendering/mesh/model-resolver';
import { LayersManager } from '@app/app/ui/layers-manager';
import { SplashScreen } from '@app/app/ui/splash-screen';
import { FeatureProviders, type MeshModelProvider } from '@app/engine/core/feature-providers';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { BaseObject } from '@ootk/src/main';

/** Event buses already wired, so a second boot (tests, reset) does not double the listeners. */
const wiredBuses = new WeakSet<EventBus>();

/** The app's model and flag rules, handed to the engine's mesh manager. */
export const createMeshModelProvider = (): MeshModelProvider => {
  const resolver = new ModelResolver();

  return {
    resolveModel: (obj) => resolver.resolve(obj as BaseObject),
    isRegisteredModel: (name) => resolver.isRegisteredModel(name),
    hasModelOverride: (obj) => ModelResolver.getObjectModelOverride((obj as BaseObject).id) !== null,
    flagRect: (obj) => flagAtlasRect(resolveFlagKey(obj as FlagSource)),
    flagAtlasPath: FLAG_ATLAS_PATH,
  };
};

/**
 * Connect the app to the rendering hooks the engine exposes: the model provider, the splash
 * loading text and the layers legend. Called once at boot, before the engine initialises, so
 * the first scheme change and the first loading step already have a listener.
 */
export const registerRenderingHooks = (): void => {
  const eventBus = EventBus.getInstance();

  FeatureProviders.setMeshModel(createMeshModelProvider());
  if (wiredBuses.has(eventBus)) {
    return;
  }
  wiredBuses.add(eventBus);
  eventBus.on(EventBusEvent.loadingStatus, (status) => SplashScreen.loadStr(SplashScreen.msg[status]));
  eventBus.on(EventBusEvent.colorSchemeLayerChange, (id) => LayersManager.change(id));
};
