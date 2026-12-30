import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { ShortcutOverrides } from '@app/engine/core/shortcut-overrides';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { hasSignedInState, resetLocalData } from '@app/engine/persistence/local-reset';
import { WORKER_CACHE_BUST_KEY } from '@app/engine/threads/web-worker-thread';
import { getCopyrightLines } from '@app/engine/utils/copyright-notice';
import { html } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import logoPng from '@public/img/logo.png';
import { wallpapers } from '@wallpapers';
import { getEl, hideEl, showEl } from '../../engine/utils/get-el';
import { loadingScreenLogos } from './loading-screen-logos';
import { LoadingTipsCache } from './loading-tips-cache';
import { MobileManager } from './mobileManager';

/** Each statement is its own block, so a narrow screen wraps it evenly instead of leaving a word or two on a line. */
const legalLines = (lines: string[]): string =>
  lines.map((line) => `<span class="legal-line">${line.replace('All rights reserved', 'All&nbsp;rights&nbsp;reserved')}</span>`).join(' ');

export abstract class SplashScreen {
  /** Wallpaper images provided by the active build profile via @wallpapers alias */
  private static splashScreenImgList_ = [...wallpapers];

  /**
   * Lazy getter so `t7e()` is resolved on first access (after i18next has
   * initialized) instead of at class-parse time. A `static readonly` object
   * evaluated these before localization loaded, so `t7e()` returned - and then
   * permanently cached - empty strings, leaving the loading messages blank.
   */
  static get msg() {
    return {
      math: t7e('loadingScreenMsgs.math'),
      science: t7e('loadingScreenMsgs.science'),
      science2: t7e('loadingScreenMsgs.science2'),
      dots: t7e('loadingScreenMsgs.dots'),
      satIntel: t7e('loadingScreenMsgs.satIntel'),
      painting: t7e('loadingScreenMsgs.painting'),
      coloring: t7e('loadingScreenMsgs.coloring'),
      elsets: t7e('loadingScreenMsgs.elsets'),
      models: t7e('loadingScreenMsgs.models'),

      cunningPlan: t7e('loadingScreenMsgs.cunningPlan'),
    };
  }

  static readonly textElId = 'loader-text';

  /**
   * Initializes the loading screen and appends it to the specified root DOM element.
   * @param rootDom The root DOM element to which the loading screen will be appended.
   */
  static initLoadingScreen(rootDom: HTMLElement) {
    const tipsFingerprint = LoadingTipsCache.fingerprint();
    const firstHint = SplashScreen.pickHint_([...SplashScreen.collectHints(), ...LoadingTipsCache.load(tipsFingerprint)]);

    // Lets the e2e baseline store read the profile from the running build (test/e2e/baseline-store.ts).
    if (rootDom.ownerDocument?.documentElement) {
      rootDom.ownerDocument.documentElement.dataset.buildProfile = typeof __IS_PRO__ !== 'undefined' && __IS_PRO__ ? 'pro' : 'oss';
    }
    rootDom.innerHTML += html`
      <div id="loading-screen" class="valign-wrapper full-loader">
        <div id="logo-inner-container" class="valign">
          <div id="logo-edition-wrapper" style="position: relative;">
          <!-- <span id="logo-text" class="logo-font">KEEP TRACK</span> -->
          <img src="${logoPng}" alt="Keep Track" id="logo-text" class="logo-font">
          <!-- <span id="logo-text-version" class="logo-font">10</span> -->
          <span id="logo-since">${t7e('loadingScreen.since2016' as TranslationKey)}</span>
          ${html`<span id="logo-edition">${t7e(`loadingScreen.edition.${__EDITION__}` as TranslationKey)}</span>`}
          </div>
          <div id="loader-text-row">
            <span id="loader-text" style="width: 100%;">${t7e('loadingScreen.downloadingScience' as TranslationKey)}</span>
            <button
            id="start-app-btn"
            disabled style="display: none;"
            class="btn btn-large btn-ui waves-effect waves-light">
              ${t7e('loadingScreen.startButton')}
            </button>
          </div>
          <div id="adsense-placeholder"></div>
        </div>
        <div id="loading-hint">${t7e('loadingScreen.hint' as TranslationKey)} <span id="loading-hint-text">${firstHint}</span></div>
        <div id="version-text">v${__VERSION__}-${__COMMIT_HASH__}</div>
        <div id="copyright-notice">
          ${legalLines(getCopyrightLines())}
        </div>
        <div id="loading-engines">
          <div id="loading-engines-lab" role="img" aria-label="Kruczek Labs">${loadingScreenLogos.kruczekLabs}</div>
          <div id="loading-engines-row">${loadingScreenLogos.ootk}${loadingScreenLogos.rftk}${loadingScreenLogos.klgs}</div>
          <div id="loading-engines-legal">${legalLines([...getCopyrightLines(), t7e('loadingScreen.engineLicense' as TranslationKey)])}</div>
        </div>
      </div>`;

    SplashScreen.trackLegalHeight_();

    if (!settingsManager.isShowLoadingHints) {
      hideEl('loading-hint');
    }

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      getEl('start-app-btn')?.addEventListener('click', () => {
        SplashScreen.handleStartAppButton();
      });

      /*
       * The hint is set once and never swapped: replacing it here changed the text just as the start button
       * appeared. Only an empty first pick (no static tips) is filled now that plugins have registered shortcuts.
       */
      const hintText = getEl('loading-hint-text', true);

      if (hintText && !hintText.textContent?.trim()) {
        hintText.textContent = SplashScreen.showHint();
      }

      // The next visit can start with one of these. A rebound key changes its tip, so store them again then.
      const saveTips = () => LoadingTipsCache.save(tipsFingerprint, SplashScreen.collectShortcutTips_());

      saveTips();
      ShortcutOverrides.onChange(saveTips);
    });
  }

  /**
   * Publishes the height of the legal text as --loading-legal-height, so the band above it (loading-screen.common.css)
   * can end where the text starts. The text wraps differently per width, language and font. Only the text's own height is
   * read: its position is wrong until the stylesheet has loaded, and no observer reports a move.
   */
  private static trackLegalHeight_(): void {
    const screen = getEl('loading-screen', true);
    const notice = getEl('copyright-notice', true);

    if (!screen || !notice) {
      return;
    }

    const measure = () => {
      // Hidden once the app starts; keep the last value then.
      if (notice.offsetHeight > 0) {
        screen.style.setProperty('--loading-legal-height', `${notice.offsetHeight}px`);
      }
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(measure).observe(notice);
    }
  }

  /**
   * A random tip: either a static one from the locale or a "Press X: action"
   * line built from a registered shortcut, so the tips can never name a key
   * the app does not actually bind.
   */
  static showHint(): string {
    return SplashScreen.pickHint_(SplashScreen.collectHints());
  }

  private static pickHint_(hints: string[]): string {
    return hints[Math.floor(Math.random() * hints.length)] ?? '';
  }

  static collectHints(): string[] {
    const staticTips = Object.values(t7e('splashScreens' as TranslationKey, { returnObjects: true }) as unknown as Record<string, string>);

    return [...new Set([...staticTips, ...SplashScreen.collectShortcutTips_()])];
  }

  private static collectShortcutTips_(): string[] {
    const tips = KeyboardShortcutRegistry.getAllForDisplay()
      .filter((entry) => entry.shortcut.description)
      .map((entry) =>
        t7e('loadingScreen.shortcutTip' as TranslationKey, {
          keys: KeyboardShortcutRegistry.formatShortcut(entry.shortcut),
          action: entry.shortcut.description,
        })
      );

    // The four arrow keys share one description; show that tip once.
    return [...new Set(tips)];
  }

  static hideSplashScreen() {
    MobileManager.checkMobileMode();

    if (settingsManager.isMobileModeEnabled) {
      SplashScreen.loadStr(SplashScreen.msg.math);
      hideEl('loading-screen');
      showEl('keeptrack-header');
      SplashScreen.hideLoadingScreenElements();
      if (!settingsManager.isAutoStart) {
        // The start button lives inside the loading screen that was just hidden, so nothing else announces it (#383:
        // the welcome tour waits on this event and never started on phones). Auto start emits it from handleStartAppButton.
        EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
      }
    }

    getEl('loader-text')!.innerText = '';

    if (!settingsManager.isAutoStart) {
      const startButton = getEl('start-app-btn') as HTMLButtonElement | null;

      if (startButton) {
        startButton.disabled = false;
      }
      showEl('start-app-btn');
    } else {
      SplashScreen.handleStartAppButton();
    }
  }

  static hideLoadingScreenElements() {
    // Display content when loading is complete.
    showEl('canvas-holder');

    hideEl('logo-text');
    hideEl('logo-edition');
    hideEl('logo-since');
    hideEl('loading-engines');
    hideEl('loading-hint');
    hideEl('logo-text-version');
    hideEl('copyright-notice');
    hideEl('version-text');
  }

  static handleStartAppButton() {
    SplashScreen.hideLoadingScreenElements();
    hideEl('start-app-btn');
    hideEl('adsense-placeholder');

    setTimeout(() => {
      hideEl('loading-screen');
      showEl('keeptrack-header');
      EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
    }, 100);
  }

  static loadStr(str: string) {
    const LoaderText = getEl(SplashScreen.textElId);

    if (!LoaderText) {
      return;
    } // If the element is not found, do nothing
    LoaderText.textContent = str;
  }

  /**
   * Boot failed even after the one-shot worker self-heal reload (see
   * KeepTrack.postStart_). Replace the dead-end "hard refresh" hint - which does
   * NOT refetch cached worker scripts - with a one-click recovery any user can
   * act on: bust the worker cache, drop cached assets + unregister the service
   * worker, then reload. `stalled` is the stalled-worker list (logged only, not
   * shown, to avoid jargon on the splash).
   */
  static showBootFailure(stalled: string) {
    errorManagerInstance.warn(t7e('errorMsgs.Boot.recoveryShown' as TranslationKey).replace('{workers}', stalled));
    SplashScreen.loadStr(t7e('loadingScreen.loadFailed' as TranslationKey));

    const container = getEl('logo-inner-container');

    if (!container || getEl('kt-recovery-btn')) {
      return;
    }

    const wrapper = document.createElement('div');

    wrapper.style.cssText = 'margin-top: 12px; display: flex; justify-content: center;';
    wrapper.innerHTML = html`
      <button id="kt-recovery-btn" class="btn btn-large btn-ui waves-effect waves-light">${t7e('loadingScreen.resetAndReload' as TranslationKey)}</button>`;
    container.appendChild(wrapper);
    getEl('kt-recovery-btn')?.addEventListener('click', () => {
      // Say what the reset clears first (no dialog support counts as yes); signing out is mentioned only when it happens
      const message = hasSignedInState() ? t7e('loadingScreen.resetConfirm') : t7e('loadingScreen.resetConfirmGuest');

      if (globalThis.confirm?.(message) === false) {
        return;
      }
      SplashScreen.recoverAndReload_();
    });
  }

  /**
   * One-click recovery for a wedged boot: bust the worker cache, clear the settings
   * this device stores and sign it out locally (a valid saved setting can wedge a
   * worker), clear cached assets (Cache API), unregister the service worker,
   * then reload. Best-effort - every step is optional and the reload always
   * happens. Nothing stored in the user's account is deleted: it returns at the
   * next sign-in.
   */
  private static recoverAndReload_() {
    try {
      globalThis.sessionStorage?.setItem(WORKER_CACHE_BUST_KEY, String(Date.now()));
    } catch {
      // sessionStorage unavailable; clearing caches below still helps.
    }

    SplashScreen.resetDisplaySettings_();

    const reload = () => {
      try {
        globalThis.location.reload();
      } catch {
        // nothing else to do
      }
    };

    const jobs: Promise<unknown>[] = [];
    const cachesApi = globalThis.caches;

    if (cachesApi) {
      jobs.push(cachesApi.keys().then((keys) => Promise.all(keys.map((k) => cachesApi.delete(k)))));
    }

    const sw = globalThis.navigator?.serviceWorker;

    if (sw) {
      jobs.push(sw.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister()))));
    }

    Promise.all(jobs)
      .catch(() => undefined)
      .finally(reload);
  }

  /**
   * Clear the settings of every stored profile and sign the device out locally
   * (see resetLocalData). What the user made, the other device keys and unsent
   * account edits stay. Best-effort; never throws.
   */
  private static resetDisplaySettings_(): void {
    resetLocalData();
  }

  private static wallpaperName_(imgPath: string): string {
    return imgPath.split('/').pop()?.split('.')[0]?.toLowerCase() ?? '';
  }

  /** Where a picture comes in two forms (`name` and `name-phone`), keep the one that fits: a tall screen cuts the sides off a wide picture. */
  private static fitToScreen_(images: string[]): string[] {
    const names = new Set(images.map((img) => SplashScreen.wallpaperName_(img)));
    const isTall = window.innerHeight > window.innerWidth;

    return images.filter((img) => {
      const name = SplashScreen.wallpaperName_(img);

      return isTall ? !names.has(`${name}-phone`) : !name.endsWith('-phone');
    });
  }

  static loadImages() {
    const splashList = settingsManager.splashScreenList;

    // Runtime filtering (used by presets like STEM/darkClouds)
    if (splashList !== null) {
      const allowedNames = new Set(splashList);

      this.splashScreenImgList_ = wallpapers.filter((imgPath) => {
        const fileName = SplashScreen.wallpaperName_(imgPath);

        return allowedNames.has(fileName) || allowedNames.has(fileName.replace(/-phone$/u, ''));
      });
    }

    this.splashScreenImgList_ = SplashScreen.fitToScreen_(this.splashScreenImgList_);

    // If no images remain, skip setting background
    if (this.splashScreenImgList_.length === 0) {
      return;
    }

    // Randomly load a splash screen - not a vulnerability
    const image = this.splashScreenImgList_[Math.floor(Math.random() * this.splashScreenImgList_.length)];
    const loadingDom = getEl('loading-screen');

    if (loadingDom) {
      loadingDom.style.backgroundImage = `url(${image})`;
      loadingDom.style.backgroundSize = 'cover';
      loadingDom.style.backgroundPosition = 'center';
      loadingDom.style.backgroundRepeat = 'no-repeat';
    }

    // Preload the rest of the images after 3 minutes
    setTimeout(
      () => {
        this.splashScreenImgList_.forEach((img) => {
          const preloadImg = new Image();

          preloadImg.src = img;
        });
      },
      3 * 60 * 1000
    );
  }
}
