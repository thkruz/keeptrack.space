import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { userActionGate } from '@app/engine/core/user-action-gate';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ICommandPaletteCapable, ICommandPaletteCommand, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { html } from '@app/engine/utils/development/formatter';
import { getEl } from '@app/engine/utils/get-el';
import { t7e } from '@app/locales/keys';
import fastForwardPng from '@public/img/icons/fast-forward.png';
import pausePng from '@public/img/icons/pause.png';
import playPng from '@public/img/icons/play.png';
import resumePng from '@public/img/icons/resume.png';
import rewindPng from '@public/img/icons/rewind.png';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import { ScenarioData, ScenarioManagementPlugin } from '../scenario-management/scenario-management';
import { TopMenu } from '../top-menu/top-menu';
import './vcr.css';

// #nav-wrapper is its own stacking context, so the Pro access timeline (z 10001) paints over anything inside it.
// While open the container lives directly under <body> (z-index in vcr.css), and goes back to the bar on close.
const openVcrPopover = (vcr: HTMLElement) => {
  if (!vcr.dataset.vcrHome) {
    vcr.dataset.vcrHome = 'nav';
    document.body.appendChild(vcr);
  }
  vcr.classList.add('vcr-popover-open');
  // One tap, one panel: the clock's date picker yields to the popover (#388).
  document.dispatchEvent(new CustomEvent('kt-vcr-popover-open'));
};
const closeVcrPopover = () => {
  const vcr = document.getElementById('vcr-container');

  if (!vcr) {
    return;
  }
  vcr.classList.remove('vcr-popover-open');
  if (vcr.dataset.vcrHome) {
    delete vcr.dataset.vcrHome;
    const navRight = document.getElementById(TopMenu.TOP_RIGHT_ID);
    const navWrapper = document.getElementById(TopMenu.NAV_WRAPPER_ID);

    if (navRight?.parentElement) {
      navRight.before(vcr);
    } else {
      navWrapper?.appendChild(vcr);
    }
  }
};
const toggleVcrPopover = () => {
  const vcr = document.getElementById('vcr-container');

  if (!vcr) {
    return;
  }
  if (vcr.classList.contains('vcr-popover-open')) {
    closeVcrPopover();
  } else {
    openVcrPopover(vcr);
  }
};

const onVcrDocumentClick = (evt: MouseEvent) => {
  const target = evt.target as Element | null;
  // A button handler may swap its own icon, detaching the click target before this runs; use the path taken at dispatch (#370).
  const path = evt.composedPath();
  const inVcr = path.some((n) => (n as Element).id === 'vcr-container');

  if (target?.closest('#datetime-status')) {
    toggleVcrPopover();
  } else if (!inVcr) {
    closeVcrPopover();
  }
};
const onVcrDocumentKeydown = (evt: KeyboardEvent) => {
  if (evt.key === 'Escape') {
    closeVcrPopover();
  } else if ((evt.key === 'Enter' || evt.key === ' ') && (evt.target as Element | null)?.closest?.('#datetime-status')) {
    evt.preventDefault();
    toggleVcrPopover();
  }
};

export class VcrPlugin extends KeepTrackPlugin implements ICommandPaletteCapable {
  readonly id = 'VcrPlugin';
  dependencies_ = [TopMenu.name];

  private static readonly DEFAULT_FORWARD_REWIND_SPEED_ = 60;

  forwardRewindSpeed = VcrPlugin.DEFAULT_FORWARD_REWIND_SPEED_;

  isRewinding = false;
  isPlaying = true;
  isFastForwarding = false;

  private rewindBtn_: HTMLElement | null = null;
  private playPauseBtn_: HTMLElement | null = null;
  private fastForwardBtn_: HTMLElement | null = null;

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: ' ',
        description: t7e('keyboard.descriptions.playPause' as Parameters<typeof t7e>[0]),
        callback: () => this.handlePlayPause(),
      },
    ];
  }

  /** Time controls from the palette: the same handlers the toolbar buttons and the Space key run. */
  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const key = (name: string) => t7e(`VcrPlugin.${name}` as Parameters<typeof t7e>[0]);
    const d = (name: string) => t7e(`keyboard.descriptions.${name}` as Parameters<typeof t7e>[0]);
    const category = 'Playback';
    const keywords = ['time', 'clock', 'simulation', 'playback'];

    return [
      { id: 'VcrPlugin.playPause', label: d('playPause'), category, keywords, callback: () => this.handlePlayPause() },
      { id: 'VcrPlugin.fastForward', label: key('cmdFastForward'), category, keywords, callback: () => this.handleFastForward() },
      { id: 'VcrPlugin.rewind', label: key('cmdRewind'), category, keywords, callback: () => this.handleRewind() },
      {
        id: 'VcrPlugin.realTime',
        label: d('realTime'),
        category,
        keywords: [...keywords, 'now'],
        callback: () => {
          if (this.verifyTimeControl() && userActionGate.allowTime({ timeMs: Date.now() })) {
            ServiceLocator.getTimeManager().changeSimulationTime(Date.now());
          }
        },
      },
    ];
  }

  addHtml(): void {
    super.addHtml();
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      const navWrapper = getEl(TopMenu.NAV_WRAPPER_ID);
      const navRight = getEl(TopMenu.TOP_RIGHT_ID);

      if (navWrapper) {
        const vcrEl = document.createElement('div');

        vcrEl.id = 'vcr-container';
        vcrEl.className = 'vcr-container';
        vcrEl.innerHTML = html`
              <div id="vcr-rewind-btn" class="vcr-btn top-menu-icons" kt-tooltip="${t7e('VcrPlugin.clickToRewind')}">
                <img class="top-menu-icons__blue-img" src="${rewindPng}">
              </div>
              <div id="vcr-play-pause-btn" class="vcr-btn top-menu-icons bmenu-item-selected" kt-tooltip="${t7e('VcrPlugin.clickToPause')}">
                <img class="top-menu-icons__blue-img" src="${pausePng}">
              </div>
              <div id="vcr-fast-forward-btn" class="vcr-btn top-menu-icons" kt-tooltip="${t7e('VcrPlugin.clickToFastForward')}">
                <img class="top-menu-icons__blue-img" src="${fastForwardPng}">
              </div>
          `;

        // Insert before nav-top-right so VCR appears on the right side
        if (navRight) {
          navRight.before(vcrEl);
        } else {
          navWrapper.appendChild(vcrEl);
        }
      }
    });
  }

  /**
   * The live scenario. ScenarioManagementPlugin.updateScenario() replaces its scenario object,
   * so a reference cached at addJs() time goes stale after the first bounds change.
   */
  private get scenario_(): ScenarioData | null {
    return PluginRegistry.getPlugin(ScenarioManagementPlugin)?.scenario ?? null;
  }

  addJs(): void {
    super.addJs();

    this.forwardRewindSpeed = (settingsManager.plugins?.[this.id] as { forwardRewindSpeed?: number })?.forwardRewindSpeed ?? VcrPlugin.DEFAULT_FORWARD_REWIND_SPEED_;

    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.rewindBtn_ = document.getElementById('vcr-rewind-btn');
      this.playPauseBtn_ = document.getElementById('vcr-play-pause-btn');
      this.fastForwardBtn_ = document.getElementById('vcr-fast-forward-btn');

      this.rewindBtn_?.addEventListener('click', this.handleRewind.bind(this));
      this.playPauseBtn_?.addEventListener('click', this.handlePlayPause.bind(this));
      this.fastForwardBtn_?.addEventListener('click', this.handleFastForward.bind(this));
    });

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => this.initNarrowPopover_());

    EventBus.getInstance().on(EventBusEvent.propRateChanged, this.onPropRateChanged_.bind(this));
    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, this.onPropRateChanged_.bind(this));
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, this.onStaticOffsetChanged_.bind(this));
  }

  /**
   * Narrow widths hide #vcr-container from the bar (vcr.css); the clock's mode label toggles it as a popover instead (#367).
   * Delegated listeners, because the clock block is built by another plugin.
   */
  private initNarrowPopover_(): void {
    const status = document.getElementById('datetime-status');

    if (status) {
      status.setAttribute('role', 'button');
      status.setAttribute('tabindex', '0');
      status.dataset.vcrToggle = 'true';
    }
    document.addEventListener('click', (evt) => onVcrDocumentClick(evt));
    document.addEventListener('keydown', (evt) => onVcrDocumentKeydown(evt));
  }

  verifyTimeControl(): boolean {
    const timeManager = ServiceLocator.getTimeManager();

    if (!timeManager.isTimeChangingEnabled) {
      ServiceLocator.getUiManager().toast(t7e('errorMsgs.catalogNotFullyInitialized'), ToastMsgType.caution, true);

      return false;
    }

    return true;
  }

  handlePlayPause(): void {
    if (!this.verifyTimeControl() || !this.playPauseBtn_) {
      return;
    }

    const timeManager = ServiceLocator.getTimeManager();

    if (this.isAtScenarioEnd_(timeManager)) {
      ServiceLocator.getUiManager().toast(t7e('VcrPlugin.endOfScenario'), ToastMsgType.caution, true);

      return;
    }

    const nextRate = timeManager.propRate === 1 ? 0 : 1;

    if (!userActionGate.allowTime({ rate: nextRate })) {
      return;
    }
    timeManager.changePropRate(nextRate);
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id);

    this.updatePausePlayBtn_();
    this.stopRewind_();
    this.stopFastForward_();
  }

  handleRewind(): void {
    if (!this.verifyTimeControl()) {
      return;
    }

    const timeManager = ServiceLocator.getTimeManager();

    if (!userActionGate.allowTime({ rate: this.isRewinding ? 1 : -this.forwardRewindSpeed })) {
      return;
    }
    if (this.isRewinding) {
      this.stopRewind_();
      timeManager.changePropRate(1);
      this.rewindBtn_?.classList.remove('bmenu-item-selected');
    } else {
      this.isRewinding = true;
      timeManager.changePropRate(-this.forwardRewindSpeed);
      this.rewindBtn_?.classList.add('bmenu-item-selected');
    }

    this.stopFastForward_();
    this.updatePausePlayBtn_();
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id);
  }

  handleFastForward(): void {
    if (!this.verifyTimeControl()) {
      return;
    }

    const timeManager = ServiceLocator.getTimeManager();

    if (!userActionGate.allowTime({ rate: this.isFastForwarding ? 1 : this.forwardRewindSpeed })) {
      return;
    }
    if (this.isFastForwarding) {
      this.stopFastForward_();
      timeManager.changePropRate(1);
      this.fastForwardBtn_?.classList.remove('bmenu-item-selected');
    } else {
      this.isFastForwarding = true;
      timeManager.changePropRate(this.forwardRewindSpeed);
      this.fastForwardBtn_?.classList.add('bmenu-item-selected');
    }

    this.stopRewind_();
    this.updatePausePlayBtn_();
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id);
  }

  private isAtScenarioEnd_(timeManager: ReturnType<typeof ServiceLocator.getTimeManager>): boolean {
    const scenarioEndTime = this.scenario_?.endTime?.getTime();

    if (typeof scenarioEndTime !== 'number') {
      return false;
    }

    return timeManager.simulationTimeObj.getTime() === scenarioEndTime;
  }

  private stopRewind_(): void {
    if (this.isRewinding) {
      this.isRewinding = false;
      this.rewindBtn_?.classList.remove('bmenu-item-selected');
    }
  }

  private stopFastForward_(): void {
    if (this.isFastForwarding) {
      this.isFastForwarding = false;
      this.fastForwardBtn_?.classList.remove('bmenu-item-selected');
    }
  }

  private updatePausePlayBtn_(): void {
    if (!this.playPauseBtn_) {
      return;
    }

    const timeManager = ServiceLocator.getTimeManager();

    this.playPauseBtn_.classList.remove('bmenu-item-help');

    if (timeManager.propRate === 0) {
      this.updateButtonForPaused_(timeManager);
    } else if (timeManager.propRate === 1) {
      this.updateButtonForPlaying_();
    } else {
      this.updateButtonForFastMode_();
    }
  }

  private updateButtonForPaused_(timeManager: ReturnType<typeof ServiceLocator.getTimeManager>): void {
    this.isPlaying = false;
    this.playPauseBtn_!.innerHTML = html`<img class="top-menu-icons__blue-img" src="${playPng}">`;

    if (this.isAtScenarioEnd_(timeManager)) {
      this.playPauseBtn_!.classList.add('bmenu-item-help');
      this.playPauseBtn_!.setAttribute('kt-tooltip', t7e('VcrPlugin.scenarioEnded'));
    } else {
      this.playPauseBtn_!.classList.add('bmenu-item-selected');
      this.playPauseBtn_!.setAttribute('kt-tooltip', t7e('VcrPlugin.clickToPlay'));
    }
  }

  private updateButtonForPlaying_(): void {
    this.isPlaying = true;
    this.playPauseBtn_!.innerHTML = html`<img class="top-menu-icons__blue-img" src="${pausePng}">`;
    this.playPauseBtn_!.setAttribute('kt-tooltip', t7e('VcrPlugin.clickToPause'));
    this.playPauseBtn_!.classList.add('bmenu-item-selected');
  }

  private updateButtonForFastMode_(): void {
    this.isPlaying = false;
    this.playPauseBtn_!.innerHTML = html`<img class="top-menu-icons__blue-img" src="${resumePng}">`;
    this.playPauseBtn_!.setAttribute('kt-tooltip', t7e('VcrPlugin.clickToResume'));
    this.playPauseBtn_!.classList.remove('bmenu-item-selected');
  }

  private onStaticOffsetChanged_(): void {
    const timeManager = ServiceLocator.getTimeManager();
    const scenarioEndTime = this.scenario_?.endTime?.getTime() ?? -Infinity;

    if (scenarioEndTime >= timeManager.simulationTimeObj.getTime()) {
      this.updatePausePlayBtn_();
    }
  }

  private onPropRateChanged_(propRate?: number): void {
    const timeManager = ServiceLocator.getTimeManager();

    propRate ??= timeManager.propRate;

    if (propRate === 0 || propRate === 1) {
      this.showNormalRate_();
    } else if (propRate > 1) {
      this.showFastForwardRate_();
    } else if (propRate <= -1) {
      this.showRewindRate_();
    }
  }

  private showNormalRate_(): void {
    this.isFastForwarding = false;
    this.isRewinding = false;
    this.fastForwardBtn_?.classList.remove('bmenu-item-selected');
    this.rewindBtn_?.classList.remove('bmenu-item-selected');
    this.updatePausePlayBtn_();
  }

  private showFastForwardRate_(): void {
    this.isFastForwarding = true;
    this.isRewinding = false;
    this.fastForwardBtn_?.classList.add('bmenu-item-selected');
    this.rewindBtn_?.classList.remove('bmenu-item-selected');
    this.updatePausePlayBtn_();
  }

  private showRewindRate_(): void {
    this.isRewinding = true;
    this.isFastForwarding = false;
    this.rewindBtn_?.classList.add('bmenu-item-selected');
    this.fastForwardBtn_?.classList.remove('bmenu-item-selected');
    this.updatePausePlayBtn_();
  }
}
