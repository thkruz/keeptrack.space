import { KeepTrack } from './keeptrack';
import { SettingsManager } from './settings/settings';

declare global {
  const __VERSION__: string;
  const __VERSION_DATE__: string;
  const __COMMIT_HASH__: string;
  const __IS_PRO__: boolean;
  const __GLB_MESH_NAMES__: readonly string[];
  const __EDITION__: string;
  /** What the build is about: 'earth-moon' leaves out other planets and deep-space missions. See build/lib/product-scope.ts. */
  const __PRODUCT_SCOPE__: 'solar-system' | 'earth-moon';
  const __PROPAGATOR_BACKEND__: 'sgp4' | 'sgp4-wasm' | 'sgp4-xp-wasm';
  /** KEEPTRACK_DEV_API_KEY for dev/watch/test builds; always '' in production builds. */
  const __DEV_API_KEY__: string;
  /** PUBLIC_TURNSTILE_SITE_KEY (public Cloudflare Turnstile site key); '' disables captcha. */
  const __TURNSTILE_SITE_KEY__: string;

  /**
   * The app's own globals. They are typed here, in a file only the host program includes, and not in a module a public
   * declaration imports, so a plugin compiled against the emitted API declarations has no `window.keepTrack`,
   * `window.settingsManager` or `window.keepTrackApi`.
   */
  interface Window {
    keepTrack: KeepTrack;
    settingsManager: SettingsManager;
    gremlins: unknown;
    randomizer: unknown;
    keepTrackApi: import('./keepTrackApi').PublicKeepTrackApi;
    dataLayer?: unknown[]; // For Google Tag Manager / gtag
    _numeric: unknown;
    satellite: import('./engine/math/sat-math').SatMath;
    settingsOverride: any;
    /** Dev inspect hook for the engine focus ids. */
    keepTrackFocus?: import('@app/engine/core/focus-target').FocusTarget;
    /** Embed API facade, installed by src/main.ts in every build. */
    keepTrackEmbed?: import('./embed/embed-types').KeepTrackEmbedApi;
    zaraz?: {
      consent?: {
        get: (key: string) => boolean;
        modal: boolean;
      };
    };
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
  interface Global {
    settingsManager: SettingsManager;
    settingsOverride: any;
  }

  let settingsManager: SettingsManager;
}

export {};
