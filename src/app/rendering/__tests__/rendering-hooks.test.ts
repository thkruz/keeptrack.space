import { createMeshModelProvider, registerRenderingHooks } from '@app/app/rendering/rendering-hooks';
import { LayersManager } from '@app/app/ui/layers-manager';
import { SplashScreen } from '@app/app/ui/splash-screen';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { MeshManager } from '@app/engine/rendering/mesh-manager';
import { vi } from 'vitest';

describe('rendering hooks', () => {
  afterEach(() => {
    FeatureProviders.clear();
    vi.restoreAllMocks();
  });

  it('shows the splash text matching each loading status', () => {
    const loadStr = vi.spyOn(SplashScreen, 'loadStr').mockImplementation(() => undefined);

    registerRenderingHooks();
    EventBus.getInstance().emit(EventBusEvent.loadingStatus, 'painting');
    EventBus.getInstance().emit(EventBusEvent.loadingStatus, 'models');

    expect(loadStr.mock.calls.map((c) => c[0])).toEqual([SplashScreen.msg.painting, SplashScreen.msg.models]);
  });

  it('forwards a color scheme layer change to the layers legend', () => {
    const change = vi.spyOn(LayersManager, 'change').mockImplementation(() => undefined);

    registerRenderingHooks();
    EventBus.getInstance().emit(EventBusEvent.colorSchemeLayerChange, 'celestrak');

    expect(change).toHaveBeenCalledWith('celestrak');
  });

  it('does not double the listeners when registered twice', () => {
    const change = vi.spyOn(LayersManager, 'change').mockImplementation(() => undefined);

    registerRenderingHooks();
    registerRenderingHooks();
    EventBus.getInstance().emit(EventBusEvent.colorSchemeLayerChange, 'x');

    expect(change).toHaveBeenCalledTimes(1);
  });

  it('registers a model provider with resolver, override check and flag atlas', () => {
    registerRenderingHooks();
    const provider = FeatureProviders.meshModel!;

    expect(provider.isRegisteredModel('sat2')).toBe(true);
    expect(provider.isRegisteredModel('no-such-model')).toBe(false);
    expect(provider.flagAtlasPath).toContain('flag-atlas');
    expect(provider.flagRect({ country: '' })).toBeNull();
    expect(createMeshModelProvider().flagRect({ operatorLogo: 'us' })).not.toBeNull();
  });

  it('keeps the app model provider when all plugin providers are cleared', () => {
    registerRenderingHooks();
    const provider = FeatureProviders.meshModel;

    FeatureProviders.clear();

    expect(provider).not.toBeNull();
    expect(FeatureProviders.meshModel).toBe(provider);
  });
});

describe('MeshManager without a model provider', () => {
  it('falls back to the generic model and no flag', () => {
    FeatureProviders.setMeshModel(null);
    const mm = new MeshManager();
    const internals = mm as unknown as { setFlag_(o: object, id: number): void };

    internals.setFlag_({ country: 'US' }, 3);

    expect(mm.currentMeshObject.flag?.enabled).toBe(false);
    expect(FeatureProviders.meshModel).toBeNull();
  });
});
