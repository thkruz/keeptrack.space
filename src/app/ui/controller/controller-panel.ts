import { runNumOnlySearch, runRegularSearch } from '@app/app/ui/search-query';
import { CameraType } from '@app/engine/camera/camera-type';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import './controller.css';
import { ControllerDemo, type DemoItem } from './controller-demo';
import { type PadKind, type Prompt, padKind, renderPrompts } from './controller-glyphs';
import { ControllerWheel } from './controller-wheel';

type Screen = 'globe' | 'home' | 'list' | 'finder' | 'results';

interface Row {
  label: string;
  /** Shown at the right edge: On, Off, a check mark or an arrow. */
  state?: string;
  run: () => void;
}

const KEYS = [...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ-.', 'Space', 'Find'];
const QUICK_PICKS = ['ISS', 'Hubble', 'Tiangong', 'Starlink'];
const PAGE = 60;
const NOTICE_MS = 3000;
const wrap = (n: number, size: number) => (n + size) % size;

/**
 * Hands-on mode for a visitor with a controller: fly around, change views, visit satellites and planets.
 * Analysis and tool panels stay out of reach on purpose; mouse or keyboard input brings the full app back.
 */
// TODO(i18n): translate controller prompts and labels in the GamepadPlugin locales.
export class ControllerPanel {
  private screen_: Screen = 'globe';
  private stack_: { screen: Screen; index: number }[] = [];
  private index_ = 0;
  private category_ = '';
  private kind_: PadKind = 'xbox';
  private resultsTitle_ = '';
  private resultPage_ = 0;
  private query_ = '';
  private results_: number[] = [];
  private rows_: Row[] = [];
  private root_?: HTMLElement;
  private list_?: HTMLElement;
  private status_?: HTMLElement;
  private prompts_?: HTMLElement;
  private pointer_?: HTMLElement;
  private focus_?: HTMLElement;
  /** What the last action did, shown for a moment in place of the status. */
  private notice_ = '';
  private noticeUntil_ = 0;
  private readonly demo_ = new ControllerDemo(() => this.open_('finder'));
  private readonly wheel_ = new ControllerWheel({
    choose: (item) => {
      this.open_('globe');
      this.run_(item);
    },
    closed: () => this.root_?.classList.remove('gp-wheel-open'),
  });
  private x_ = 0;
  private y_ = 0;

  get navigating() {
    return this.screen_ !== 'globe' || Boolean(this.dialog_());
  }

  get isWheelOpen() {
    return this.wheel_.isOpen;
  }

  /** The wheel opens over the globe; elsewhere LB pages through lists. */
  get canOpenWheel() {
    return this.globe;
  }

  /** Setting: LB opens the wheel with one press and it stays open, for players who cannot hold LB and aim. */
  get isWheelOneTouch() {
    return PersistenceManager.getInstance().getItem(StorageKey.CONTROLLER_WHEEL_ONE_TOUCH) === 'true';
  }

  get globe() {
    return this.screen_ === 'globe' && !this.dialog_() && !this.start_();
  }

  openWheel(isHeld: boolean): boolean {
    if (!this.root_ || this.dialog_()) {
      return false;
    }
    this.root_.classList.add('gp-wheel-open');
    this.wheel_.open(this.root_, this.demo_.categories(), isHeld, this.kind_);
    this.prompt_(
      '',
      isHeld
        ? [
            ['lb', 'Let go to choose'],
            ['east', 'Cancel'],
          ]
        : [
            ['dpadX', 'Left wheel'],
            ['dpadY', 'Right wheel'],
            ['south', 'Choose'],
            ['east', 'Cancel'],
          ]
    );

    return true;
  }

  aimWheel(lx: number, ly: number, rx: number, ry: number): void {
    this.wheel_.aim(lx, ly, rx, ry);
  }

  releaseWheel(): void {
    this.wheel_.commit();
    this.render_();
  }

  /** Once per frame while the pad is in use. */
  update(): void {
    if (this.dialog_()) {
      this.promptDialog_();
    } else if (this.screen_ === 'globe' && !this.wheel_.isOpen) {
      this.promptGlobe_();
    }
  }

  /** Mouse-wheel units, so satellite-relative zoom and the camera limits match the desktop controls. */
  zoom(delta: number): void {
    const camera = ServiceLocator.getMainCamera();

    if (delta && [CameraType.FIXED_TO_EARTH, CameraType.FIXED_TO_SAT_LVLH, CameraType.FIXED_TO_SAT_ECI, CameraType.PLANETARIUM].includes(camera.cameraType)) {
      camera.zoomWheel(delta);
    }
  }

  private start_() {
    const start = document.getElementById('start-app-btn') as HTMLButtonElement | null;

    return start && !start.disabled && !start.hidden && start.style.display !== 'none' && !start.classList.contains('start-hidden') ? start : null;
  }

  private dialog_() {
    return document.activeElement?.closest<HTMLElement>('.kt-tour-popover, [role="dialog"][aria-modal="true"], dialog[open]');
  }

  /** @param padId the browser's name for the pad, which decides the button pictures. */
  show(padId = ''): void {
    if (!this.root_) {
      this.root_ = document.createElement('section');
      this.root_.id = 'kt-gamepad';
      this.root_.innerHTML =
        '<div class="gp-panel"><strong></strong><div class="gp-list"></div></div><div class="gp-hint"><div class="gp-status"></div><div class="gp-rows"></div></div><div class="gp-pointer"></div>';
      this.list_ = this.root_.querySelector<HTMLElement>('.gp-list')!;
      this.status_ = this.root_.querySelector<HTMLElement>('.gp-status')!;
      this.prompts_ = this.root_.querySelector<HTMLElement>('.gp-rows')!;
      this.pointer_ = this.root_.querySelector<HTMLElement>('.gp-pointer')!;
      document.body.append(this.root_);
    }
    this.kind_ = padKind(padId);
    this.root_.dataset.pad = this.kind_;
    document.body.classList.add('kt-controller-active');
    this.root_.hidden = false;
    if (!this.start_()) {
      // Tool panels cannot be used from the pad, so do not leave one covering the globe.
      ServiceLocator.getUiManager().hideSideMenus();
    }
    this.center_();
    this.open_('globe');
  }

  onFocus(target: EventTarget | null): void {
    if (this.root_ && !this.root_.hidden && target instanceof HTMLElement && this.dialog_()) {
      this.promptDialog_();
    }
  }

  destroy(): void {
    this.hide();
    this.root_?.remove();
    this.root_ = undefined;
  }

  hide(): void {
    this.wheel_.close();
    this.demo_.showAll();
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
    if (screen === 'globe') {
      this.stack_ = [];
    } else if (!returning && this.screen_ !== screen) {
      this.stack_.push({ screen: this.screen_, index: this.index_ });
    }
    if (screen === 'finder' && !returning) {
      this.query_ = '';
    }
    if (!this.start_()) {
      this.demo_.begin();
    }
    this.screen_ = screen;
    this.index_ = index;
    this.render_();
  }

  private back_(): void {
    const last = this.stack_.pop();

    this.open_(last?.screen ?? 'globe', last?.index, true);
  }

  /** Run a wheel or menu item and say what changed. */
  private run_(item: DemoItem): void {
    if (item.reason) {
      this.say_(`${item.label}  ·  ${item.reason}`);

      return;
    }
    item.run();
    if (item.isToggle) {
      this.say_(`${item.label}  ·  ${this.demo_.item(item.id)?.isActive ? 'On' : 'Off'}`);
    } else if (item.id.startsWith('look.') || item.id.startsWith('color.')) {
      this.say_(item.label);
    }
  }

  private say_(text: string): void {
    this.notice_ = text;
    this.noticeUntil_ = performance.now() + NOTICE_MS;
    this.render_();
  }

  private act_(action: () => void): void {
    action();
    this.render_();
  }

  private track_(id: number): void {
    this.demo_.track(id);
    this.open_('globe');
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
    this.query_ = (this.query_ + (key === 'Space' ? ' ' : key)).slice(0, 40);
    this.render_();
  }

  // ---- Prompts ----

  private prompt_(status: string, ...rows: Prompt[][]): void {
    if (this.status_!.textContent !== status) {
      this.status_!.textContent = status;
    }
    renderPrompts(this.prompts_!, rows, this.kind_);
  }

  private promptDialog_(): void {
    this.prompt_('', [
      ['dpad', 'Move'],
      ['south', 'Choose'],
      ['east', 'Close'],
    ]);
  }

  private promptGlobe_(): void {
    if (this.start_()) {
      this.prompt_('', [['south', 'Start']]);

      return;
    }
    const { view, isAwayFromEarth, selected } = this.demo_;
    const isLook = view === 'eye' || view === 'stand' || view === 'fly';
    const moves: Prompt[] = [];

    this.root_!.classList.toggle('gp-look', isLook);
    if (view === 'fly') {
      moves.push(['leftStick', 'Fly'], ['rightStick', 'Look'], [['lt', 'rt'], 'Down / up']);
    } else if (view === 'eye') {
      moves.push(['leftStick', 'Look']);
    } else if (view === 'stand') {
      moves.push(['leftStick', 'Look'], [['lt', 'rt'], 'Zoom']);
    } else {
      moves.push(['leftStick', 'Spin'], [['lt', 'rt'], 'Zoom'], ['rightStick', 'Aim'], ['south', 'Pick']);
    }
    if (selected >= 0 || this.demo_.isGroupShown) {
      moves.push(['rb', 'Next']);
    }
    if (isLook || isAwayFromEarth || selected >= 0 || this.demo_.isGroupShown) {
      moves.push(['east', 'Back']);
    }
    moves.push(['west', 'Surprise me']);
    const isNotice = this.notice_ !== '' && performance.now() < this.noticeUntil_;

    this.prompt_(isNotice ? this.notice_ : this.demo_.status, moves, [
      ['lb', this.isWheelOneTouch ? 'More' : 'Hold: more'],
      ['dpadX', 'Camera'],
      ['dpadY', 'Speed'],
      ['view', ServiceLocator.getTimeManager().propRate === 0 ? 'Play' : 'Pause'],
      ['menu', 'Menu'],
    ]);
  }

  // ---- Screens ----

  private render_(): void {
    if (!this.root_) {
      return;
    }
    const mode = this.screen_;
    const rows: Row[] = [];
    let title = '';
    let prompts: Prompt[] = [
      ['dpad', 'Move'],
      ['south', 'Choose'],
      ['east', 'Back'],
      ['menu', 'Close'],
    ];

    this.root_.dataset.screen = mode;
    if (mode === 'globe') {
      this.promptGlobe_();

      return;
    }
    if (mode === 'home') {
      title = 'Menu';
      this.buildHome_(rows);
    } else if (mode === 'list') {
      const category = this.demo_.categories().find((entry) => entry.id === this.category_)!;

      title = category.label;
      for (const item of category.items) {
        rows.push(this.itemRow_(item));
      }
    } else if (mode === 'finder') {
      title = this.query_ || 'Type a satellite name';
      prompts = [
        ['dpad', 'Move'],
        ['south', 'Type'],
        ['west', 'Delete'],
        ['north', 'Find'],
        ['east', 'Back'],
      ];
      rows.push(...KEYS.map((key) => ({ label: key, run: () => (key === 'Find' ? this.search_() : this.typeKey_(key)) })));
      rows.push(...QUICK_PICKS.map((label) => ({ label, run: () => this.search_(label.toUpperCase()) })));
    } else {
      const pages = Math.max(1, Math.ceil(this.results_.length / PAGE));

      title = `${this.resultsTitle_}  ·  ${this.results_.length}`;
      if (pages > 1) {
        title += `  ·  ${this.resultPage_ + 1}/${pages}`;
        prompts.splice(2, 0, [['lb', 'rb'], 'Page']);
      }
      this.buildResults_(rows);
    }
    this.rows_ = rows;
    this.root_.querySelector('strong')!.textContent = title;
    this.prompt_('', prompts);
    this.list_!.replaceChildren(
      ...rows.map(({ label, state }) => {
        const row = document.createElement('div');

        row.textContent = label;
        if (state) {
          row.dataset.state = state;
        }

        return row;
      })
    );
    this.highlight_(Math.min(this.index_, rows.length - 1));
  }

  private buildHome_(rows: Row[]): void {
    rows.push({ label: 'Find a satellite', state: '›', run: () => this.open_('finder') });
    for (const category of this.demo_.categories()) {
      rows.push({
        label: category.label,
        state: '›',
        run: () => {
          this.category_ = category.id;
          this.open_('list');
        },
      });
    }
    rows.push({
      label: 'Wheel opens',
      state: this.isWheelOneTouch ? 'One press' : 'While held',
      run: () => {
        PersistenceManager.getInstance().saveItem(StorageKey.CONTROLLER_WHEEL_ONE_TOUCH, String(!this.isWheelOneTouch));
        this.render_();
      },
    });
    rows.push({
      label: 'Start over',
      run: () => {
        this.demo_.startOver();
        this.open_('globe');
      },
    });
  }

  private itemRow_(item: DemoItem): Row {
    const check = item.isActive ? '✓' : undefined;
    const onOff = item.isActive ? 'On' : 'Off';

    return {
      label: item.reason ? `${item.label}  ·  ${item.reason}` : item.label,
      state: item.isToggle && !item.reason ? onOff : check,
      run: () => {
        if (item.reason) {
          return;
        }
        // An on/off item stays here so the next one is a step away. Search opens its own screen.
        if (!item.isToggle) {
          this.open_('globe');
        }
        this.run_(item);
      },
    };
  }

  private buildResults_(rows: Row[]): void {
    const catalog = ServiceLocator.getCatalogManager();
    const first = this.resultPage_ * PAGE;

    for (const id of this.results_.slice(first, first + PAGE)) {
      const sat = catalog.getSat(id, GetSatType.EXTRA_ONLY);

      if (sat) {
        rows.push({
          label: sat.name,
          run: () => {
            this.demo_.setResults(this.results_);
            this.track_(id);
          },
        });
      }
    }
    if (!rows.length) {
      rows.push({ label: 'No matches. Try another name', run: () => this.back_() });
    }
  }

  private highlight_(index: number): void {
    const list = this.list_!;

    list.children[this.index_]?.classList.remove('gp-selected');
    this.index_ = index;
    const row = list.children[index];

    row.classList.add('gp-selected');
    row.scrollIntoView({ block: 'nearest' });
  }

  // ---- Input ----

  private handleDialog_(dialog: HTMLElement, key: number): void {
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [role="button"], a[href], input:not(:disabled)')).filter(
      (button) => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden'
    );
    const active = buttons.indexOf(document.activeElement as HTMLElement);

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
      if (!this.wheel_.isOpen) {
        this.render_();
      }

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
    } else if (key === 9) {
      this.open_(this.screen_ === 'globe' ? 'home' : 'globe');
    } else if (this.screen_ === 'globe') {
      this.pressGlobe_(key, held);
    } else {
      this.pressMenu_(key);
    }
  }

  private pressGlobe_(key: number, held: boolean): void {
    this.notice_ = '';
    switch (key) {
      case 0:
        this.pick_();
        break;
      case 1:
        this.act_(() => this.demo_.back());
        break;
      case 2:
        this.act_(() => this.demo_.surprise());
        break;
      case 3:
        this.open_('finder');
        break;
      case 4:
      case 5:
        this.act_(() => this.demo_.cycle(key === 4 ? -1 : 1));
        break;
      case 8:
        this.act_(() => (held ? this.demo_.live() : this.demo_.pause()));
        break;
      case 10:
        this.demo_.resetCamera();
        this.center_();
        break;
      case 12:
      case 13:
        this.act_(() => this.demo_.changeSpeed(key === 12 ? 1 : -1));
        break;
      case 14:
      case 15:
        this.act_(() => this.demo_.cycleView(key === 14 ? -1 : 1));
        break;
      default:
        break;
    }
  }

  /** Reuse the asynchronously resolved nearest dot, just like a pointer press. */
  private pick_(): void {
    const id = ServiceLocator.getHoverManager().getHoverId();

    if (id >= 0 && !this.root_!.classList.contains('gp-look')) {
      this.track_(id);
    }
  }

  private pressMenu_(key: number): void {
    const isFinder = this.screen_ === 'finder';

    if (key === 0) {
      this.rows_[this.index_].run();
    } else if (key === 1) {
      this.back_();
    } else if (key === 2 && isFinder) {
      this.query_ = this.query_.slice(0, -1);
      this.render_();
    } else if (key === 3 && isFinder) {
      this.search_();
    } else if (key === 4 || key === 5) {
      this.page_(key === 4 ? -1 : 1);
    } else if (key >= 12) {
      const delta = key === 12 || key === 14 ? -1 : 1;

      if (isFinder && key <= 13) {
        const column = this.index_ % 10;
        const lines = column < QUICK_PICKS.length ? 5 : 4;

        this.highlight_(wrap(Math.floor(this.index_ / 10) + delta, lines) * 10 + column);
      } else {
        this.highlight_(wrap(this.index_ + delta, this.rows_.length));
      }
    }
  }

  private page_(delta: number): void {
    const pages = Math.ceil(this.results_.length / PAGE);

    if (this.screen_ === 'results' && pages > 1) {
      this.resultPage_ = wrap(this.resultPage_ + delta, pages);
      this.index_ = 0;
      this.render_();
    }
  }

  private center_(): void {
    this.x_ = window.innerWidth / 2;
    this.y_ = window.innerHeight / 2;
    this.move(0, 0, 0);
  }

  move(x: number, y: number, dt: number): void {
    if (!this.pointer_ || this.navigating) {
      return;
    }
    const speed = dt * Math.hypot(x, y) * 1.15;

    this.x_ = Math.max(0, Math.min(window.innerWidth - 1, this.x_ + speed * x));
    this.y_ = Math.max(0, Math.min(window.innerHeight - 1, this.y_ + speed * y));
    this.pointer_.style.transform = `translate(${this.x_}px,${this.y_}px)`;
    const { state } = ServiceLocator.getMainCamera();

    ServiceLocator.getInputManager().isPointerOverCanvas = true;
    state.mouseX = this.x_;
    state.mouseY = this.y_;
  }
}
