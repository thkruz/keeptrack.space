/**
 * Runtime side of the Plugin API 2.0 services (see ./services for the contract). Not exported from any facade entry:
 * `index.ts` installs these getters on the public `keepTrackApi`.
 *
 * `resolve` is the app object's getter, so a test that stubs `ServiceLocator` or the app `keepTrackApi` is honoured
 * on every call.
 */
import type { OrbitManager } from '@app/app/rendering/orbit-manager';
import type { SoundManager } from '@app/engine/audio/sound-manager';
import type { SoundNames } from '@app/engine/audio/sounds';
import type { Disposable } from '@app/engine/core/disposable';
import type { ToastAction, ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import type { DotsManager } from '@app/engine/rendering/dots-manager';
import type { IDotsShaderProvider } from '@app/engine/rendering/dots-shader-provider';
import type { LineManager } from '@app/engine/rendering/line-manager';
import type { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PluginApiUnavailableError } from './catalog-commands';
import type { ColorSchemeService, DotsService, HoverService, LineService, OrbitService, RendererService, SearchService, SoundService, UiService } from './services';

/** The UI manager members the wrapper calls; a mock in a test may omit any of them. */
interface UiManagerLike {
  toast?(message: string, type: ToastMsgType, isLong?: boolean, action?: ToastAction): void;
  dismissAllToasts?(): void;
  doSearch?(searchString: string, isPreventDropDown?: boolean): void;
  hideSideMenus?(): void;
  bottomIconPress?(el: HTMLElement): void;
  updateNextPassOverlay?(isForce: boolean): void;
  searchManager?: {
    isResultsOpen?: boolean;
    getCurrentSearch?(): string;
    doSearch?(searchString: string, isPreventDropDown?: boolean): void;
    hideResults?(): void;
    closeSearch?(isForce?: boolean): void;
  };
}

interface HoverManagerLike {
  hoveringSat?: number;
  getHoverId?(): number;
}

/** The one UI service object. Members resolve the UI manager when called, so it is valid before the UI is built. */
export const createUiService = (resolve: () => unknown): UiService => {
  const ui = (): UiManagerLike | null => (resolve() as UiManagerLike | null | undefined) ?? null;
  const search = (): NonNullable<UiManagerLike['searchManager']> | null => ui()?.searchManager ?? null;

  const searchService: SearchService = Object.freeze(
    Object.create(null, {
      isResultsOpen: { enumerable: true, get: () => search()?.isResultsOpen === true },
      getCurrentSearch: { enumerable: true, value: (): string => search()?.getCurrentSearch?.() ?? '' },
      doSearch: { enumerable: true, value: (...args: [string, boolean?]): void => search()?.doSearch?.(...args) },
      hideResults: { enumerable: true, value: (): void => search()?.hideResults?.() },
      closeSearch: { enumerable: true, value: (...args: [boolean?]): void => search()?.closeSearch?.(...args) },
    }) as SearchService
  );

  return Object.freeze(
    Object.create(null, {
      toast: {
        enumerable: true,
        // Rest arguments: forward exactly what the plugin passed (no trailing undefined), as the manager call did.
        value: (...args: [string, ToastMsgType, boolean?, ToastAction?]): void => {
          const m = ui();

          if (!m?.toast) {
            errorManagerInstance.warn(args[0]);

            return;
          }
          m.toast(...args);
        },
      },
      dismissAllToasts: { enumerable: true, value: (): void => ui()?.dismissAllToasts?.() },
      doSearch: { enumerable: true, value: (...args: [string, boolean?]): void => ui()?.doSearch?.(...args) },
      hideSideMenus: { enumerable: true, value: (): void => ui()?.hideSideMenus?.() },
      bottomIconPress: { enumerable: true, value: (el: { readonly id: string }): void => ui()?.bottomIconPress?.(el as HTMLElement) },
      updateNextPassOverlay: { enumerable: true, value: (isForce: boolean): void => ui()?.updateNextPassOverlay?.(isForce) },
      searchManager: { enumerable: true, value: searchService },
    }) as UiService
  );
};

const soundServices_ = new WeakMap<object, SoundService>();

/** The sound service for the current sound manager, or null when sound is not built. One object per manager. */
export const getSoundService = (resolve: () => unknown): SoundService | null => {
  const manager = resolve() as SoundManager | null | undefined;

  if (!manager) {
    return null;
  }
  let service = soundServices_.get(manager);

  if (!service) {
    service = Object.freeze(
      Object.create(null, {
        play: { enumerable: true, value: (soundName: SoundNames): void => manager.play(soundName) },
        toggleMute: { enumerable: true, value: (): boolean => manager.toggleMute() },
      }) as SoundService
    );
    soundServices_.set(manager, service);
  }

  return service;
};

/** The one hover service object; reads resolve the hover manager each time. */
export const createHoverService = (resolve: () => unknown): HoverService => {
  const hover = (): HoverManagerLike | null => (resolve() as HoverManagerLike | null | undefined) ?? null;

  return Object.freeze(
    Object.create(null, {
      hoveringSat: { enumerable: true, get: () => hover()?.hoveringSat ?? -1 },
      getHoverId: { enumerable: true, value: (): number => hover()?.getHoverId?.() ?? -1 },
    }) as HoverService
  );
};

const PROVIDER_METHODS_ = ['getShaderConfig', 'initExtraBuffers', 'setupExtraVao', 'setExtraUniforms', 'updateExtraBuffers', 'resetBufferState'] as const;

/**
 * Register a dots shader provider (extra attributes, uniforms and GLSL for the dot shaders); the dot shaders rebuild
 * with it. Dispose the result to remove it. Throws TypeError when `provider` lacks one of the
 * {@link IDotsShaderProvider} methods, and PluginApiUnavailableError when the dots manager is not built.
 */
export function registerDotsShaderProvider(provider: IDotsShaderProvider): Disposable {
  const missing = PROVIDER_METHODS_.filter((m) => typeof (provider as unknown as Record<string, unknown> | null)?.[m] !== 'function');

  if (missing.length > 0) {
    throw new TypeError(`registerDotsShaderProvider: provider is missing ${missing.join(', ')}`);
  }
  const dots = ServiceLocator.getDotsManager();

  if (!dots) {
    throw new PluginApiUnavailableError('registerDotsShaderProvider: the dots manager is not built yet');
  }

  return dots.registerShaderProvider(provider);
}

/** Compile-time check that each manager returned as a live reference satisfies its service interface. */
type Satisfies_<T, S> = T extends S ? true : never;
export const LIVE_SERVICES_MATCH_: readonly [
  Satisfies_<DotsManager, DotsService>,
  Satisfies_<OrbitManager, OrbitService>,
  Satisfies_<LineManager, LineService>,
  Satisfies_<ColorSchemeManager, ColorSchemeService>,
  Satisfies_<WebGLRenderer, RendererService>,
] = [true, true, true, true, true];

/**
 * The host renderer with its frame-loop members (update, render, updatePMatrix, glInit). First-party only, from
 * `/internal`, for features that run their own render pass (the exposure simulator) or rebuild GL state (ground
 * view); plugins use `keepTrackApi.getRenderer()`.
 */
export const getHostRenderer = (): WebGLRenderer => ServiceLocator.getRenderer();
