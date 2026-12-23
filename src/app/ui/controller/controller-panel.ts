import { WatchlistStore } from '@app/app/data/watchlist-store';
import { explainDisabledPluginReason } from '@app/app/ui/plugin-drawer-helpers';
import { SatSelection } from '@app/app/ui/sat-selection';
import { runNumOnlySearch, runRegularSearch } from '@app/app/ui/search-query';
import { CameraType } from '@app/engine/camera/camera-type';
import { GetSatType, SolarBody } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { userActionGate } from '@app/engine/core/user-action-gate';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { settingsManager } from '@app/settings/settings';
import './controller.css';
import { ControllerForm } from './controller-form';
import { type Choice, ControllerLibrary, type LibraryScreen } from './controller-library';
import { ControllerTimeline } from './controller-timeline';
import { controllerTools, type ToolGroup, toolTitles } from './controller-tools';
import { ControllerWheel, type WheelTool } from './controller-wheel';

type Screen =
  LibraryScreen | ToolGroup | 'tool' | 'more' | 'entry' | 'globe' | 'home' | 'finder' | 'results' | 'watchlist' | 'actions' | 'time' | 'cursor' | 'details' | 'timeline';

const steps = [1000, 60000, 3600000, 86400000];
const stepNames = ['1 second', '1 minute', '1 hour', '1 day'];
const rates = [-3600, -60, -10, -1, 0, 1, 10, 60, 3600];
const keys = [...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ-.', 'Space', 'Find'];
const entryKeys = [...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ-.', 'Space', 'Done', ',', ':', '+', '/'];
const wrap = (n: number, size: number) => (n + size) % size;

// TODO(i18n): translate controller hints, actions and keyboard labels in the GamepadPlugin locales.
export class ControllerPanel {
  private screen_: Screen = 'globe';
  private stack_: { screen: Screen; index: number }[] = [];
  private index_ = 0;
  private readonly timeline_ = new ControllerTimeline();
  private step_ = 1;
  private readonly library_ = new ControllerLibrary();
  private resultsTitle_ = '';
  private resultPage_ = 0;
  private query_ = '';
  private results_: number[] = [];
  private cycleWatchlist_ = false;
  private choices_: Choice[] = [];
  private root_?: HTMLElement;
  private list_?: HTMLElement;
  private hint_?: HTMLElement;
  private pointer_?: HTMLElement;
  private focus_?: HTMLElement;
  private tool_: KeepTrackPlugin | null = null;
  private more_: { label: string; tools: WheelTool[] } = { label: '', tools: [] };
  private entry_: { field: HTMLInputElement | HTMLTextAreaElement; label: string } | null = null;
  /** One-line result of the last tool, shown until the next screen. */
  private notice_ = '';
  private readonly wheel_ = new ControllerWheel({
    choose: (tool) => this.openTool_(tool),
    more: (label, tools) => {
      this.more_ = { label, tools };
      this.open_('more');
    },
    closed: () => this.root_?.classList.remove('gp-wheel-open'),
  });
  private readonly form_ = new ControllerForm({
    hint: (text) => {
      // A panel's delayed redraw must not replace the hints of the keyboard, the wheel or a dialog.
      if (this.screen_ === 'tool' && !this.isWheelOpen && !this.dialog_()) {
        this.hint_!.textContent = text;
      }
    },
    type: (field, label) => {
      this.entry_ = { field, label };
      this.query_ = field.value;
      this.open_('entry');
    },
    close: () => {
      ServiceLocator.getUiManager().hideSideMenus();
      this.open_('globe');
    },
  });
  private x_ = 0;
  private y_ = 0;

  get navigating() {
    return (this.screen_ !== 'globe' && this.screen_ !== 'cursor') || Boolean(this.dialog_());
  }

  get isWheelOpen() {
    return this.wheel_.isOpen;
  }

  /** The wheel opens over the globe or a tool panel; elsewhere LB pages through lists. */
  get canOpenWheel() {
    return (this.screen_ === 'globe' || this.screen_ === 'tool') && !this.dialog_() && !this.start_();
  }

  /** Setting: LB opens the wheel with one press and it stays open, for players who cannot hold LB and aim. */
  get isWheelOneTouch() {
    return PersistenceManager.getInstance().getItem(StorageKey.CONTROLLER_WHEEL_ONE_TOUCH) === 'true';
  }

  openWheel(isHeld: boolean): boolean {
    if (!this.root_ || this.dialog_()) {
      return false;
    }
    this.root_.classList.add('gp-wheel-open');
    this.wheel_.open(this.root_, isHeld);
    this.hint_!.textContent = isHeld
      ? 'Left stick  Category     Right stick  Tool     Release LB  Open     B  Cancel'
      : 'Left stick / ◀ ▶  Category     Right stick / ▲ ▼  Tool     A  Open     B  Cancel';

    return true;
  }

  aimWheel(lx: number, ly: number, rx: number, ry: number): void {
    this.wheel_.aim(lx, ly, rx, ry);
  }

  releaseWheel(): void {
    this.wheel_.commit();
    this.afterWheel_();
  }

  /** Restore the hint line when the wheel closed without changing the screen. */
  private afterWheel_(): void {
    if (this.wheel_.isOpen) {
      return;
    }
    if (this.screen_ === 'tool') {
      this.form_.refresh();
    } else {
      this.render_();
    }
  }

  /** Once per frame while the pad is in use. */
  update(): void {
    // The tool can close its own panel, for example after a sensor is chosen.
    if (this.screen_ === 'tool' && !this.tool_?.isMenuButtonActive) {
      this.open_('globe');
    }
  }

  /** Mouse-wheel units, so satellite-relative zoom and the camera limits match the desktop controls. */
  zoom(delta: number): void {
    const camera = ServiceLocator.getMainCamera();

    if (delta && [CameraType.FIXED_TO_EARTH, CameraType.FIXED_TO_SAT_LVLH, CameraType.FIXED_TO_SAT_ECI].includes(camera.cameraType)) {
      camera.zoomWheel(delta);
    }
  }

  private openTool_({ id, label }: WheelTool): void {
    const plugin = PluginRegistry.plugins.find((entry) => entry.bottomIconElementName === id);

    if (!plugin) {
      return;
    }
    if (plugin.isIconDisabled) {
      if (!explainDisabledPluginReason(id)) {
        EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, id);
      }
      this.open_('globe');

      return;
    }
    const hasPanel = Boolean(plugin.sideMenuElementName);

    // The click is a toggle, so an open panel only needs focus.
    if (!(hasPanel && plugin.isMenuButtonActive)) {
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, id);
    }
    if (hasPanel && plugin.isMenuButtonActive) {
      this.showTool_(plugin);
    } else {
      this.open_('globe');
      // A tool behind the sign-in gate opens the sign-in prompt instead, so say nothing about it here.
      if (!hasPanel && plugin.isGateOpen()) {
        this.notice_ = `${label}  ·  ${plugin.isMenuButtonActive ? 'On' : 'Off'}`;
        this.render_();
      }
    }
  }

  private showTool_(plugin: KeepTrackPlugin): void {
    this.tool_ = plugin;
    this.open_('globe');
    this.open_('tool');
    this.form_.open(plugin.sideMenuElementName);
    const settle = (tries: number) => {
      if (this.screen_ === 'tool' && this.tool_ === plugin && !this.form_.refresh() && tries > 0) {
        requestAnimationFrame(() => settle(tries - 1));
      }
    };

    settle(120);
  }

  get inTimeline() {
    return this.screen_ === 'timeline';
  }

  get globe() {
    return this.screen_ === 'globe' && !this.dialog_() && !this.start_();
  }

  private start_() {
    const start = document.getElementById('start-app-btn') as HTMLButtonElement | null;

    return start && !start.disabled && !start.hidden && start.style.display !== 'none' && !start.classList.contains('start-hidden') ? start : null;
  }

  private dialog_() {
    return document.activeElement?.closest<HTMLElement>('.kt-tour-popover, [role="dialog"][aria-modal="true"], dialog[open]');
  }

  show(): void {
    if (!this.root_) {
      this.root_ = document.createElement('section');
      this.root_.id = 'kt-gamepad';
      this.root_.innerHTML = '<div class="gp-panel"><strong></strong><div class="gp-list"></div></div><div class="gp-hint"></div><div class="gp-pointer"></div>';
      this.list_ = this.root_.querySelector<HTMLElement>('.gp-list')!;
      this.hint_ = this.root_.querySelector<HTMLElement>('.gp-hint')!;
      this.pointer_ = this.root_.querySelector<HTMLElement>('.gp-pointer')!;
      document.body.append(this.root_);
    }
    document.body.classList.add('kt-controller-active');
    this.root_.hidden = false;
    this.center_();
    this.open_('globe');
    // Pick up a panel that was opened with the mouse.
    const open = PluginRegistry.plugins.find((plugin) => plugin.isMenuButtonActive && plugin.sideMenuElementName);

    if (open && !this.start_()) {
      this.showTool_(open);
    }
  }

  onFocus(target: EventTarget | null): void {
    if (!this.root_ || this.root_.hidden || !(target instanceof HTMLElement)) {
      return;
    }
    if (target.closest('.kt-tour-popover')) {
      this.hint_!.textContent = 'D-pad  Navigate     A  Choose     B  Skip tour';
    }
  }

  destroy(): void {
    this.hide();
    this.root_?.remove();
    this.root_ = undefined;
  }

  hide(): void {
    this.wheel_.close();
    this.form_.close();
    this.timeline_.close();
    this.library_.restoreIsolation();
    document.body.classList.remove('kt-controller-active');
    if (this.root_) {
      this.root_.hidden = true;
    }
    this.focus_?.classList.remove('gp-focus');
    this.focus_ = undefined;
    this.stack_ = [];
    this.screen_ = 'globe';
  }

  private open_(screen: Screen, index = 0, returning = false): void {
    if (this.screen_ === 'timeline') {
      this.timeline_.close();
    }
    if (screen !== 'tool' && screen !== 'entry') {
      this.form_.close();
    }
    this.notice_ = '';
    if (screen === 'timeline') {
      this.timeline_.open(this.hint_!);
    }
    if (screen === 'globe' || screen === 'cursor') {
      this.stack_ = [];
    } else if (!returning && this.screen_ !== screen) {
      this.stack_.push({ screen: this.screen_, index: this.index_ });
    }
    const wasCursor = this.screen_ === 'cursor';

    if (screen === 'watchlist' && !returning) {
      this.resultPage_ = 0;
    }
    this.screen_ = screen;
    if (wasCursor && screen === 'globe') {
      this.move(0, 0, 0);
    }
    this.index_ = index;
    this.render_();
  }

  private back_(): void {
    const last = this.stack_.pop();

    if (this.screen_ === 'entry') {
      this.query_ = '';
    }

    this.open_(last?.screen ?? 'globe', last?.index, true);
  }

  private get selected_(): number {
    return SatSelection.getInstance().selectedSat;
  }

  private get watch_() {
    return this.watchPlugin_?.isGateOpen() ? WatchlistStore.getInstance() : null;
  }

  private get watchPlugin_() {
    return PluginRegistry.getPluginById('WatchlistPlugin');
  }

  private track_(id: number): void {
    const manager = SatSelection.getInstance();

    if (!userActionGate.allowSelection(id)) {
      return;
    }
    if (id >= 0 && !ServiceLocator.getCatalogManager().getSat(id)?.active) {
      return;
    }
    this.library_.restoreIsolation();
    this.library_.returnFromFirstPerson();
    this.library_.returnToEarth();
    manager.select(id);
    if (id >= 0 && manager.selectedSat === id) {
      manager.followSelected();
    }
    this.open_('globe');
  }

  private toggleWatch_(id: number): void {
    const watch = this.watch_;

    if (!watch || !Number.isInteger(id) || id < 0) {
      return;
    }
    if (watch.has(id)) {
      watch.remove(id);
    } else {
      watch.add(id);
    }
    this.render_();
  }

  private search_(query = this.query_): void {
    this.query_ = query.trim();
    if (!this.query_) {
      return;
    }
    const search = /^\d+$/u.test(this.query_) ? runNumOnlySearch : runRegularSearch;
    const catalog = ServiceLocator.getCatalogManager();

    this.results_ = [...new Set(search(this.query_, false).results.map((sat) => Number(sat.id)))].filter((id) => catalog.getSat(id, GetSatType.EXTRA_ONLY)?.active);
    this.resultsTitle_ = this.query_;
    this.resultPage_ = 0;
    this.open_('results');
  }

  private typeKey_(key: string): void {
    this.query_ = (this.query_ + (key === 'Space' ? ' ' : key)).slice(0, 200);
    this.render_();
  }

  private finishEntry_(): void {
    const field = this.entry_?.field;

    if (field?.isConnected && field.value !== this.query_) {
      field.value = this.query_;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.back_();
  }

  private ids_(watch: boolean): number[] {
    return watch ? (this.watch_?.ids() ?? []) : this.results_;
  }

  private cycle_(direction: number): void {
    const ids = this.ids_(this.cycleWatchlist_);

    if (!ids.length) {
      this.open_(this.watch_ ? 'watchlist' : 'finder');

      return;
    }
    const index = ids.indexOf(this.selected_);

    const first = direction > 0 ? 0 : ids.length - 1;

    this.track_(ids[index < 0 ? first : wrap(index + direction, ids.length)]);
  }

  private time_(action: 'pause' | 'live' | 'jump' | 'rate', amount = 0): void {
    const clock = ServiceLocator.getTimeManager();

    if (!clock.isTimeChangingEnabled) {
      return;
    }
    if (action === 'pause') {
      clock.toggleTime();
    } else if (action === 'live') {
      if (userActionGate.allowTime({ rate: 1, timeMs: Date.now() })) {
        clock.changePropRate(1);
        clock.changeStaticOffset(0);
      }
    } else if (action === 'jump') {
      const timeMs = clock.simulationTimeObj.getTime() + amount * steps[this.step_];

      if (userActionGate.allowTime({ timeMs })) {
        clock.changeSimulationTime(timeMs);
      }
    } else {
      const rate = amount > 0 ? rates.find((r) => r > clock.propRate) : [...rates].reverse().find((r) => r < clock.propRate);

      if (rate !== undefined && userActionGate.allowTime({ rate })) {
        clock.changePropRate(rate);
      }
    }
    this.render_();
  }

  private changeStep_(delta: number): void {
    this.step_ = wrap(this.step_ + delta, steps.length);
    this.render_();
  }

  private render_(): void {
    if (!this.root_) {
      return;
    }
    const mode = this.screen_;
    const id = this.selected_;
    const watch = this.watch_;
    const clock = ServiceLocator.getTimeManager();
    const step = stepNames[this.step_];
    const choices: Choice[] = [];
    const add = (label: string, run: () => void, satId?: number) => choices.push({ label, run, satId });
    const page = (label: string, screen: Screen) => add(label, () => this.open_(screen));
    const catalog = ServiceLocator.getCatalogManager();
    const name = (satId: number) => catalog.getSat(satId, GetSatType.EXTRA_ONLY)?.name ?? 'Satellite';
    let title = 'Controller';
    let hint = 'D-pad  Navigate     A  Choose     B  Back     Menu  Globe';

    this.root_.dataset.screen = mode;
    if (mode === 'details') {
      this.hint_!.textContent = 'Right stick / ↑ ↓  Scroll details     LB / RB  Page     B  Back';

      return;
    }
    if (mode === 'timeline') {
      this.timeline_.update(this.hint_!);

      return;
    }
    if (mode === 'tool') {
      this.form_.refresh();

      return;
    }
    if (mode === 'globe') {
      this.hint_!.textContent = this.start_()
        ? 'A  Begin'
        : `Hold LB  Tools     Y  Find     X  Actions     Menu  Side menu     View  Pause / play     ◀ ▶  ±${step}     ${clock.propRate}×`;

      if (ServiceLocator.getMainCamera().cameraType === CameraType.SATELLITE_FIRST_PERSON) {
        this.hint_!.textContent = 'First person     Left stick  Look around     B  Previous view     Menu  Side menu';
      } else if (settingsManager.centerBody && settingsManager.centerBody !== SolarBody.Earth) {
        this.hint_!.textContent = 'B  Return to Earth     Menu  Side menu';
      } else if (this.library_.isolated) {
        this.hint_!.textContent = 'Isolated     B  Restore satellites     X  Actions     Menu  Side menu';
      }

      if (!this.start_()) {
        if (id >= 0) {
          this.hint_!.textContent += '     RS  Details';
        }
        if (this.timeline_.available) {
          this.hint_!.textContent += '     LS  Timeline';
        }
        if (this.notice_) {
          this.hint_!.textContent = `${this.notice_}\n${this.hint_!.textContent}`;
        }
      }

      return;
    }
    if (mode === 'cursor') {
      this.hint_!.textContent = 'Right stick  Point     A  Click     B  Exit cursor';

      return;
    }
    const signIn = () => {
      this.open_('globe');
      KeepTrackPlugin.requestSignIn();
    };

    if (mode === 'actions') {
      if (id >= 0) {
        title = name(id);
        if (watch) {
          add(watch.has(id) ? 'Remove from watchlist' : 'Add to watchlist', () => this.toggleWatch_(id));
        } else if (this.watchPlugin_) {
          add('Sign in to add to watchlist', signIn);
        }
        add(this.library_.isolated ? 'Restore satellites' : 'Isolate satellite', () => {
          if (this.library_.isolated) {
            this.library_.restoreIsolation();
          } else if (id === this.selected_ && userActionGate.allowSelection(id)) {
            this.library_.isolate(id);
          }
          this.open_('globe');
        });
        add('Follow satellite', () => this.track_(id));
        page('Scroll details', 'details');
        add('Deselect', () => this.track_(-1));
      } else {
        title = 'Globe actions';
        const camera = ServiceLocator.getMainCamera();

        add(camera.state.isAutoRotate ? 'Stop Earth rotation' : 'Start Earth rotation', () => {
          camera.autoRotate();
          this.open_('globe');
        });
        add('Reset camera orientation', () => {
          this.resetCamera_();
          this.open_('globe');
        });
        add('Center aiming ring', () => {
          this.open_('globe');
          this.center_();
        });
      }
    } else if (mode === 'home') {
      title = 'Side menu';
      page('Find satellites', 'finder');
      if (watch) {
        page(`Watchlist  ·  ${watch.count()}`, 'watchlist');
      } else if (this.watchPlugin_) {
        add('Watchlist  ·  Sign in', signIn);
      }
      page('Satellite groups', 'groups');
      page('Simulation time', 'time');
      page('Camera & views', 'views');
      page('Map layers', 'layers');
      page('Colors & appearance', 'appearance');
      page('Catalog filters', 'filters');
      page('Observer & passes', 'observer');
      page('Explore', 'explore');
      add('Tool wheel', () => {
        this.open_('globe');
        this.openWheel(false);
      });
      page('Virtual cursor', 'cursor');
      add(`LB opens tools  ·  ${this.isWheelOneTouch ? 'One press' : 'While held'}`, () => {
        PersistenceManager.getInstance().saveItem(StorageKey.CONTROLLER_WHEEL_ONE_TOUCH, String(!this.isWheelOneTouch));
        this.render_();
      });
    } else if (mode === 'layers' || mode === 'filters' || mode === 'views') {
      title = toolTitles[mode];
      hint = mode === 'views' ? 'A  Switch camera     B  Back' : 'A  Toggle     B  Back     Menu  Globe';
      for (const tool of controllerTools(mode, id)) {
        const [on, off] = mode === 'views' ? ['Active', ''] : ['On', 'Off'];
        const status = tool.active ? on : off;

        add(status ? `${tool.label}   ·   ${status}` : tool.label, () => {
          // Selection or login can change while the menu is open.
          const current = controllerTools(mode, this.selected_).find((entry) => entry.command === tool.command);

          if (current && (mode !== 'views' || (this.selected_ === id && userActionGate.allowSelection(id)))) {
            if (current.command === 'SatelliteViewPlugin.activate') {
              this.library_.rememberFrame();
            }
            current.run();
          }
          if (mode === 'views') {
            this.open_('globe');
          } else {
            this.render_();
          }
        });
      }
      if (mode === 'views') {
        if (id < 0) {
          page('Find a satellite to follow', 'finder');
        } else {
          add('Return to Earth', () => this.track_(-1));
        }
        add('Reset camera orientation', () => {
          this.resetCamera_();
          this.open_('globe');
        });
      }
      if (!choices.length) {
        add('Back to side menu', () => this.back_());
      }
    } else if (mode === 'finder') {
      title = this.query_ || 'Satellite name or NORAD ID';
      hint = 'A  Type     X  Delete     Y  Find     B  Back     ↑  Quick picks';
      for (const key of keys) {
        add(key, () => {
          if (key === 'Find') {
            this.search_();
          } else {
            this.typeKey_(key);
          }
        });
      }
      for (const shortcut of ['ISS', 'Hubble', 'Tiangong', 'Starlink']) {
        add(shortcut, () => this.search_(shortcut.toUpperCase()));
      }
    } else if (mode === 'more') {
      title = this.more_.label;
      for (const tool of this.more_.tools) {
        add(tool.reason ? `${tool.label}  ·  ${tool.reason}` : tool.label, () => this.openTool_(tool));
      }
    } else if (mode === 'entry') {
      title = `${this.entry_?.label ?? ''}:  ${this.query_ || '…'}`;
      hint = 'A  Type     X  Delete     Y  Done     B  Cancel';
      for (const key of entryKeys) {
        add(key, () => (key === 'Done' ? this.finishEntry_() : this.typeKey_(key)));
      }
    } else if (mode === 'time') {
      title = `Simulation time  ·  ${clock.propRate}×`;
      add(clock.propRate === 0 ? 'Resume' : 'Pause', () => this.time_('pause'));
      add('Return to live time', () => this.time_('live'));
      add('Slower / reverse', () => this.time_('rate', -1));
      add('Faster / forward', () => this.time_('rate', 1));
      add(`Step size  ·  ${step}`, () => this.changeStep_(1));
      add(`Back ${step}`, () => this.time_('jump', -1));
      add(`Forward ${step}`, () => this.time_('jump', 1));
      if (this.timeline_.available) {
        page('Access timeline', 'timeline');
      }
    } else if (mode === 'results' || mode === 'watchlist') {
      const watching = mode === 'watchlist';

      const ids = this.ids_(watching);
      const pages = Math.max(1, Math.ceil(ids.length / 60));

      this.resultPage_ = Math.min(this.resultPage_, pages - 1);
      title = `${watching ? 'Watchlist' : this.resultsTitle_} · ${ids.length}`;
      if (pages > 1) {
        title += ` · ${this.resultPage_ + 1}/${pages}`;
      }
      hint = watch ? 'A  Track     X  Toggle watchlist     LB / RB  Page     B  Back' : 'A  Track     LB / RB  Page     B  Back';
      const first = this.resultPage_ * 60;

      for (const satId of ids.slice(first, first + 60)) {
        const sat = catalog.getSat(satId, GetSatType.EXTRA_ONLY);

        if (sat) {
          add(
            `${(watch?.has(satId) ? '★  ' : '') + sat.name}   ·   ${sat.sccNum}`,
            () => {
              this.cycleWatchlist_ = watching;
              this.track_(satId);
            },
            satId
          );
        }
      }
      if (!choices.length) {
        add(watching ? 'Empty watchlist  ·  Find satellites' : 'No matches  ·  Edit search', () => (watching ? this.open_('finder') : this.back_()));
      }
    } else {
      const section = this.library_.build(mode, id, {
        open: (screen) => this.open_(screen),
        back: () => this.back_(),
        refresh: () => this.render_(),
        members: (label, ids) => {
          this.resultsTitle_ = label;
          this.results_ = ids;
          this.resultPage_ = 0;
          this.open_('results');
        },
      });

      title = section.title;
      choices.push(...section.rows);
      if (mode === 'passes') {
        hint = 'A  Jump to pass     B  Back     Check catalog age before use';
      }
    }

    this.choices_ = choices;
    this.root_.querySelector('strong')!.textContent = title;
    this.hint_!.textContent = hint;
    this.list_!.replaceChildren(
      ...choices.map(({ label }) => {
        const row = document.createElement('div');

        row.textContent = label;

        return row;
      })
    );
    this.highlight_(Math.min(this.index_, choices.length - 1));
  }

  private highlight_(index: number): void {
    const list = this.list_!;

    list.children[this.index_]?.classList.remove('gp-selected');
    this.index_ = index;
    const row = list.children[index];

    row.classList.add('gp-selected');
    row.scrollIntoView({ block: 'nearest' });
  }

  private handleDialog_(dialog: HTMLElement, key: number): void {
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [role="button"], a[href], input:not(:disabled)')).filter(
      (button) => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden'
    );
    const active = buttons.indexOf(document.activeElement as HTMLElement);

    this.hint_!.textContent = 'D-pad  Navigate     A  Choose     B  Back';
    if (key === 1) {
      const cancel = buttons.find((b) =>
        b.matches('[data-tour-button="explore"], [data-tour-action="cancel-skip"], [data-tour-action="skip"], [data-dismiss], .close, [data-action="cancel"]')
      );

      if (cancel) {
        cancel.click();
      } else {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      this.render_();
    } else if (key === 0 && active >= 0) {
      buttons[active].click();
      this.render_();
    } else if (buttons.length && (key >= 12 || key === 0)) {
      const delta = key === 12 || key === 14 ? -1 : 1;

      this.focus_?.classList.remove('gp-focus');
      this.focus_ = buttons[active < 0 ? 0 : wrap(active + delta, buttons.length)];
      this.focus_.classList.add('gp-focus');
      this.focus_.focus();
    }
  }

  press(key: number, held = false): void {
    if (!this.root_) {
      return;
    }
    if (this.wheel_.isOpen) {
      this.wheel_.press(key);
      this.afterWheel_();

      return;
    }
    const start = this.start_();

    if (start) {
      if (key === 0) {
        start.click();
        this.render_();
      }

      return;
    }
    const dialog = this.dialog_();

    if (dialog) {
      this.handleDialog_(dialog, key);

      return;
    }
    const mode = this.screen_;

    if (key === 9) {
      const destination = mode === 'globe' ? 'home' : 'globe';

      this.open_(held && mode !== 'cursor' ? 'cursor' : destination);
    } else if (mode === 'tool') {
      this.form_.press(key);
    } else if (mode === 'timeline') {
      if (key === 1 || key === 10 || !this.timeline_.available) {
        this.back_();
      } else if (key === 6 || key === 7) {
        this.time_('jump', key === 6 ? -1 : 1);
      } else if (key === 8) {
        this.time_(held ? 'live' : 'pause');
      } else {
        this.timeline_.update(this.hint_!, key);
      }
    } else if (mode === 'details') {
      const box = document.getElementById('sat-infobox');

      if (!box || key === 1 || key === 11) {
        this.back_();
      } else if (key === 12 || key === 13 || key === 4 || key === 5) {
        box.scrollTop += (key === 12 || key === 4 ? -1 : 1) * (key < 6 ? box.clientHeight * 0.8 : 90);
      }
    } else if (mode === 'cursor') {
      if (key === 0) {
        const target = document.elementFromPoint(this.x_, this.y_);

        if (target instanceof HTMLElement && !(target instanceof HTMLCanvasElement)) {
          target.click();
        } else {
          target?.closest<HTMLElement>('button,a,[role="button"]')?.click();
        }
      } else if (key === 1) {
        this.open_('globe');
      } else if (key === 12 || key === 13) {
        let el = document.elementFromPoint(this.x_, this.y_);

        while (el && el.scrollHeight <= el.clientHeight) {
          el = el.parentElement;
        }
        el?.scrollBy(0, key === 12 ? -120 : 120);
      }
    } else if (mode !== 'globe') {
      this.menu_(key);
    } else if (key === 0) {
      // Reuse the asynchronously resolved nearest dot, just like a pointer press.
      const id = ServiceLocator.getHoverManager().getHoverId();

      if (id >= 0) {
        this.track_(id);
      }
    } else if (key === 1) {
      if (this.library_.returnFromFirstPerson() || this.library_.returnToEarth()) {
        this.render_();
      } else if (this.library_.isolated) {
        this.library_.restoreIsolation();
        this.render_();
      } else {
        this.track_(-1);
      }
    } else if (key === 2 || key === 3) {
      this.open_(key === 2 ? 'actions' : 'finder');
    } else if (key === 4 || key === 5) {
      this.cycle_(key === 4 ? -1 : 1);
    } else if (key === 8) {
      this.time_(held ? 'live' : 'pause');
    } else if (key === 10 && this.timeline_.available) {
      this.open_('timeline');
    } else if (key === 11 && this.selected_ >= 0) {
      this.open_('details');
    } else if (key === 10) {
      this.resetCamera_();
    } else if (key === 11) {
      this.center_();
    } else if (key === 12 || key === 13) {
      this.changeStep_(key === 12 ? 1 : -1);
    } else if (key === 14 || key === 15) {
      this.time_('jump', key === 14 ? -1 : 1);
    }
  }

  private menu_(key: number): void {
    const finder = this.screen_ === 'finder' || this.screen_ === 'entry';

    if (key === 0) {
      this.choices_[this.index_].run();
    } else if (key === 1) {
      this.back_();
    } else if (key === 2 && finder) {
      this.query_ = this.query_.slice(0, -1);
      this.render_();
    } else if (key === 2 && (this.screen_ === 'watchlist' || this.screen_ === 'results')) {
      const id = this.choices_[this.index_].satId;

      if (id !== undefined) {
        this.toggleWatch_(id);
      }
    } else if (key === 3 && finder) {
      if (this.screen_ === 'entry') {
        this.finishEntry_();
      } else {
        this.search_();
      }
    } else if (key >= 12 || key === 4 || key === 5) {
      let delta = key === 12 || key === 14 || key === 4 ? -1 : 1;

      if (key === 4 || key === 5) {
        if (this.screen_ === 'watchlist' || this.screen_ === 'results') {
          const pages = Math.ceil(this.ids_(this.screen_ === 'watchlist').length / 60);

          if (pages > 1) {
            this.resultPage_ = wrap(this.resultPage_ + delta, pages);
            this.index_ = 0;
            this.render_();

            return;
          }
        }
        delta *= 6;
      } else if (finder && key <= 13) {
        const column = this.index_ % 10;
        const rows = column < 4 ? 5 : 4;

        this.highlight_(wrap(Math.floor(this.index_ / 10) + delta, rows) * 10 + column);

        return;
      }
      this.highlight_(wrap(this.index_ + delta, this.choices_.length));
    }
  }

  private resetCamera_(): void {
    const camera = ServiceLocator.getMainCamera();

    camera.state.isPanReset = true;
    camera.state.isLocalRotateReset = true;
    camera.state.ftsRotateReset = true;
  }

  private center_(): void {
    this.x_ = window.innerWidth / 2;
    this.y_ = window.innerHeight / 2;
    this.move(0, 0, 0);
  }

  move(x: number, y: number, dt: number): void {
    if (this.screen_ === 'tool' && !this.dialog_()) {
      this.form_.scroll(y * dt);

      return;
    }
    if (this.screen_ === 'details' && !this.dialog_()) {
      document.getElementById('sat-infobox')?.scrollBy(0, y * dt);

      return;
    }
    if (!this.pointer_ || this.navigating) {
      return;
    }
    const speed = dt * Math.hypot(x, y) * 1.15;

    this.x_ = Math.max(0, Math.min(window.innerWidth - 1, this.x_ + speed * x));
    this.y_ = Math.max(0, Math.min(window.innerHeight - 1, this.y_ + speed * y));
    this.pointer_.style.transform = `translate(${this.x_}px,${this.y_}px)`;
    if (this.screen_ === 'globe') {
      const input = ServiceLocator.getInputManager();
      const camera = ServiceLocator.getMainCamera();

      input.isPointerOverCanvas = true;
      camera.state.mouseX = this.x_;
      camera.state.mouseY = this.y_;
    }
  }
}
