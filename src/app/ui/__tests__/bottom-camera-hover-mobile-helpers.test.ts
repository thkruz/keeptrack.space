/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private helpers directly. */
import { BottomMenu } from '@app/app/ui/bottom-menu';
import { CameraControlWidget } from '@app/app/ui/camera-control-widget';
import { HoverManager } from '@app/app/ui/hover-manager';
import { MobileManager } from '@app/app/ui/mobileManager';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { KeepTrack } from '@app/keeptrack';
import { Radians, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe('BottomMenu utility section helpers', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
  });

  const section = (id: string, withIcon: boolean) => `
    <div class="utility-section-header"></div>
    <div id="${id}" class="utility-section-icons">${withIcon ? '<span></span>' : ''}</div>
    <hr class="utility-section-divider" />`;

  it('hides an empty section with its header and divider', () => {
    document.body.innerHTML = section('s1', false);
    const el = document.getElementById('s1')!;

    expect((BottomMenu as Any)['updateUtilitySection_']('s1')).toBe(false);
    expect(el.style.display).toBe('none');
    expect((el.previousElementSibling as HTMLElement).style.display).toBe('none');
    expect((el.nextElementSibling as HTMLElement).style.display).toBe('none');
  });

  it('leaves unrelated neighbours alone', () => {
    document.body.innerHTML = '<p></p><div id="s3"></div><p></p>';
    const el = document.getElementById('s3')!;

    expect((BottomMenu as Any)['updateUtilitySection_']('s3')).toBe(false);
    expect(el.style.display).toBe('none');
    expect((el.previousElementSibling as HTMLElement).style.display).toBe('');
    expect((el.nextElementSibling as HTMLElement).style.display).toBe('');
  });

  it('shows a populated section', () => {
    document.body.innerHTML = section('s2', true);
    const el = document.getElementById('s2')!;

    el.style.display = 'none';
    expect((BottomMenu as Any)['updateUtilitySection_']('s2')).toBe(true);
    expect(el.style.display).toBe('');
  });

  it('hides the panel when no section has icons and shows it otherwise', () => {
    document.body.innerHTML = `<div id="${BottomMenu.utilityPanelId}">${section(BottomMenu.utilityCameraContainerId, false)}${section(BottomMenu.utilityLayerContainerId, false)}${section(BottomMenu.utilitySettingsContainerId, false)}</div>`;
    (BottomMenu as Any)['updateUtilitySectionVisibility_']();
    expect(document.getElementById(BottomMenu.utilityPanelId)!.style.display).toBe('none');

    document.getElementById(BottomMenu.utilityLayerContainerId)!.innerHTML = '<span></span>';
    (BottomMenu as Any)['updateUtilitySectionVisibility_']();
    expect(document.getElementById(BottomMenu.utilityPanelId)!.style.display).toBe('');
  });
});

describe('CameraControlWidget helpers (j2)', () => {
  let widget: CameraControlWidget;
  let savedCtx: unknown;
  let savedDrawCameraWidget: boolean;
  const p = () => widget as Any;

  beforeEach(() => {
    setupStandardEnvironment();
    savedDrawCameraWidget = settingsManager.drawCameraWidget;
    document.body.insertAdjacentHTML('beforeend', '<div id="canvas-holder"></div>');
    widget = CameraControlWidget.getInstance();
    widget.init();
    savedCtx = p().ctx_;
  });

  afterEach(() => {
    // The widget is a singleton: put back what the tests above overwrote.
    p().ctx_ = savedCtx;
    settingsManager.drawCameraWidget = savedDrawCameraWidget;
    vi.restoreAllMocks();
  });

  describe('checkIfNeedsFlipped_ (reached through a canvas click)', () => {
    const clickAxis = (axis: string | null, yaw: number, pitch: number) => {
      const camera = ServiceLocator.getMainCamera();
      const align = vi.spyOn(p(), 'alignCameraToAxis_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'getClickedAxis_').mockReturnValue(axis);
      vi.spyOn(camera, 'autoRotate').mockImplementation(() => undefined);
      camera.state.camYawTarget = yaw as Radians;
      camera.state.camPitchTarget = pitch as Radians;
      p().canvas_.dispatchEvent(new MouseEvent('click', { clientX: 1, clientY: 1 }));

      return align;
    };
    const HALF = Math.PI / 2;
    // [clicked axis, yaw target, pitch target, axis the widget aligns to]
    const rows: [string, number, number, string][] = [
      ['X', HALF, 0, '-X'],
      ['-X', -HALF, 0, 'X'],
      ['Y', Math.PI, 0, '-Y'],
      ['-Y', 0, 0, 'Y'],
      ['Z', 0, HALF, '-Z'],
      ['-Z', 0, -HALF, 'Z'],
    ];

    it.each(rows)('a click on %s with yaw %f and pitch %f aligns to %s', (axis, yaw, pitch, flipped) => {
      expect(clickAxis(axis, yaw, pitch)).toHaveBeenLastCalledWith(flipped);
    });

    it.each([
      ['X', 0, 0],
      ['-X', HALF, 0],
      ['Y', 0, 0],
      ['-Y', Math.PI, 0],
      ['Z', 0, 0],
      ['-Z', 0, HALF],
      // Z rows read the pitch target, not the yaw target; X and Y rows read the yaw target, not the pitch.
      ['Z', HALF, 0],
      ['X', 0, HALF],
    ])('a click on %s with yaw %f and pitch %f is not flipped', (axis, yaw, pitch) => {
      expect(clickAxis(axis, yaw, pitch)).toHaveBeenLastCalledWith(axis);
    });

    it('does nothing when no axis was hit', () => {
      expect(clickAxis(null, HALF, HALF)).not.toHaveBeenCalled();
    });
  });

  it('syncWidgetVisibility_ hides once on a transition and reports false', () => {
    settingsManager.drawCameraWidget = false;
    p().lastWidgetVisible_ = true;
    expect(p().syncWidgetVisibility_()).toBe(false);
    expect(p().canvas_.style.display).toBe('none');
    expect(p().lastWidgetVisible_).toBe(false);
    p().canvas_.style.display = 'block';
    expect(p().syncWidgetVisibility_()).toBe(false);
    expect(p().canvas_.style.display).toBe('block');
  });

  it('syncWidgetVisibility_ shows once on a transition and reports true', () => {
    settingsManager.drawCameraWidget = true;
    p().ctx_ = {};
    p().lastWidgetVisible_ = false;
    expect(p().syncWidgetVisibility_()).toBe(true);
    expect(p().canvas_.style.display).toBe('block');
    expect(p().canvas_.style.pointerEvents).toBe('auto');
    p().canvas_.style.display = 'none';
    expect(p().syncWidgetVisibility_()).toBe(true);
    expect(p().canvas_.style.display).toBe('none');
  });

  it('drawAxisSphere_ labels only front-facing positive axes', () => {
    const sphere = vi.spyOn(p(), 'drawSphere_').mockImplementation(() => undefined);
    const label = vi.spyOn(p(), 'drawLabel_').mockImplementation(() => undefined);
    const base = { axisName: 'X', screenX: 1, screenY: 2, depthOpacity: 1, isHovered: false };

    p().drawAxisSphere_({ ...base, isPositive: true, depthScale: 1 });
    expect(label).toHaveBeenCalledTimes(1);
    p().drawAxisSphere_({ ...base, isPositive: true, depthScale: 0.5, isHovered: true });
    p().drawAxisSphere_({ ...base, axisName: '-X', isPositive: false, depthScale: 1 });
    expect(label).toHaveBeenCalledTimes(1);
    expect(sphere).toHaveBeenCalledTimes(3);
  });
});

describe('HoverManager static-object helpers (j2)', () => {
  let hm: HoverManager;
  let savedEnableHoverOverlay: boolean;
  const p = () => hm as Any;

  beforeEach(() => {
    setupStandardEnvironment();
    savedEnableHoverOverlay = settingsManager.enableHoverOverlay;
    settingsManager.enableHoverOverlay = true;
    hm = new HoverManager();
    hm.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.enableHoverOverlay = savedEnableHoverOverlay;
  });

  it('starConstellationLabel_ needs both parts', () => {
    expect(HoverManager['starConstellationLabel_']('a', 'b')).toBe('a b');
    expect(HoverManager['starConstellationLabel_']('a', undefined)).toBe('');
    expect(HoverManager['starConstellationLabel_'](undefined, 'b')).toBe('');
  });

  it('starName_ walks proper name, bayer, flamsteed, HR then name', () => {
    expect(HoverManager['starName_']({ pname: 'Sirius' } as Any)).toBe('Sirius');
    expect(HoverManager['starName_']({ bayer: 'Alpha', constellation: 'CMa' } as Any)).toBe('Alpha CMa');
    expect(HoverManager['starName_']({ flamsteed: '9', constellation: 'CMa' } as Any)).toBe('9 CMa');
    expect(HoverManager['starName_']({ hr: '2491', name: 'x' } as Any)).toBe('HR 2491');
    expect(HoverManager['starName_']({ name: 'plain' } as Any)).toBe('plain');
  });

  it('star_ fills the three lines', () => {
    p().star_({ name: 'n', vmag: 1.234, constellation: 'Ori', colorTemp: 5000 });
    expect(p().satHoverBoxNode1.textContent).toBe('n');
    expect(p().satHoverBoxNode2.textContent).toBe('Ori · Mag 1.23');
    expect(p().satHoverBoxNode3.textContent).toMatch(/5.?000K/u);
    p().star_({ name: 'n' });
    expect(p().satHoverBoxNode2.textContent).toBe('Mag ?');
    expect(p().satHoverBoxNode3.textContent).toBe('');
  });

  it('isPlanetaryType_ separates planetary bodies', () => {
    expect(HoverManager['isPlanetaryType_'](SpaceObjectType.MOON)).toBe(true);
    expect(HoverManager['isPlanetaryType_'](SpaceObjectType.ASTEROID)).toBe(true);
    expect(HoverManager['isPlanetaryType_'](SpaceObjectType.STAR)).toBe(false);
  });

  it('staticObj_ dispatches by type', () => {
    const names = ['launchSite_', 'launchFacility_', 'controlFacility_', 'planet_', 'star_', 'sensor_'];
    const spies = names.map((n) => vi.spyOn(p(), n).mockImplementation(() => undefined));
    const types = [
      SpaceObjectType.LAUNCH_SITE,
      SpaceObjectType.LAUNCH_FACILITY,
      SpaceObjectType.CONTROL_FACILITY,
      SpaceObjectType.GAS_GIANT,
      SpaceObjectType.STAR,
      SpaceObjectType.OPTICAL,
    ];

    for (const type of types) {
      p().staticObj_({ type });
    }
    for (const s of spies) {
      expect(s).toHaveBeenCalledTimes(1);
    }
  });

  it('sensor_ shows system and band for radars and unknown fallbacks', () => {
    p().sensor_({ name: 'S', type: SpaceObjectType.PHASED_ARRAY_RADAR, country: 'US', system: 'Cobra', freqBand: 'L' });
    expect(p().satHoverBoxNode2.textContent).toBe('US');
    expect(p().satHoverBoxNode3.textContent).toBe('Cobra (L)');
    p().sensor_({ name: 'T', type: SpaceObjectType.OPTICAL, system: 'Tele', freqBand: 'L' });
    expect(p().satHoverBoxNode3.textContent).toBe('Tele');
    p().sensor_({ name: 'U', type: SpaceObjectType.OPTICAL });
    expect(p().satHoverBoxNode3.textContent).not.toBe('');
  });

  it('isScreenPosUnusable_ flags errors, gaps and off-screen points', () => {
    const f = HoverManager['isScreenPosUnusable_'];

    expect(f({ error: true, x: 1, y: 1 })).toBe(true);
    expect(f({ x: undefined, y: 1 })).toBe(true);
    expect(f({ x: 1, y: undefined })).toBe(true);
    expect(f({ x: window.innerWidth + 1, y: 1 })).toBe(true);
    expect(f({ x: 1, y: window.innerHeight + 1 })).toBe(true);
    expect(f({ x: 1, y: 1 })).toBe(false);
  });

  it('resolveHoverScreenPos_ projects, hides when off screen and honours polar mouse coordinates', () => {
    const cam = { cameraType: CameraType.CURRENT };

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(cam as Any);
    const getScreenCoords = vi.fn(() => ({ x: 5, y: 6 }));
    const renderer = { getScreenCoords } as Any;

    expect(p().resolveHoverScreenPos_({}, renderer)).toEqual({ screenX: 5, screenY: 6 });
    getScreenCoords.mockReturnValue({ error: true } as Any);
    expect(p().resolveHoverScreenPos_({}, renderer)).toBeNull();
    expect(p().satHoverBoxDOM.style.display).toBe('none');
    cam.cameraType = CameraType.POLAR_VIEW;
    getScreenCoords.mockClear();
    expect(p().resolveHoverScreenPos_({}, renderer, 9, 8)).toEqual({ screenX: 9, screenY: 8 });
    expect(getScreenCoords).not.toHaveBeenCalled();
  });
});

describe('MobileManager keyboard bounds', () => {
  it('uses the panned visual viewport and restores the header when the keyboard closes', () => {
    const viewport = { offsetTop: 14, height: 106 };
    const { body } = document;

    vi.stubGlobal('visualViewport', viewport);
    try {
      (MobileManager as Any).syncViewport_();
      expect(body.style.getPropertyValue('--mobile-visible-top')).toBe('14px');
      expect(body.style.getPropertyValue('--mobile-visible-bottom')).toBe('120px');
      expect(body.classList.contains('kt-short-viewport')).toBe(true);

      viewport.offsetTop = 0;
      viewport.height = 411;
      (MobileManager as Any).syncViewport_();
      expect(body.style.getPropertyValue('--mobile-visible-top')).toBe('0px');
      expect(body.style.getPropertyValue('--mobile-visible-bottom')).toBe('411px');
      expect(body.classList.contains('kt-short-viewport')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      body.classList.remove('kt-short-viewport');
      body.style.removeProperty('--mobile-visible-top');
      body.style.removeProperty('--mobile-visible-bottom');
    }
  });
});

describe('MobileManager logo settings (j2)', () => {
  let savedSettings: Record<string, unknown>;

  beforeEach(() => {
    setupStandardEnvironment();
    // Shallow snapshot: checkMobileMode rewrites many top-level settings.
    savedSettings = { ...(settingsManager as Any) };
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(settingsManager, savedSettings);
  });

  it.each([
    [2, 80, 48],
    [8, 96, 64],
    [undefined, 96, 64],
  ])('chooses a mobile mesh for %s GiB without limiting the catalog', (deviceMemory, width, height) => {
    const original = { ...settingsManager.satShader };

    try {
      vi.stubGlobal('navigator', { deviceMemory });
      settingsManager.earthNumLatSegs = 256;
      settingsManager.earthNumLonSegs = 256;
      (MobileManager as Any).applyMobileOverrides_();
      expect(settingsManager.earthNumLatSegs).toBe(width);
      expect(settingsManager.earthNumLonSegs).toBe(height);
      expect(settingsManager.isEnableJscCatalog).toBe(true);
      settingsManager.earthNumLatSegs = 32;
      (MobileManager as Any).applyMobileOverrides_();
      expect(settingsManager.earthNumLatSegs).toBe(32);
    } finally {
      vi.unstubAllGlobals();
      Object.assign(settingsManager.satShader, original);
    }
  });

  const setRootWidth = (width: number) => {
    document.body.innerHTML = '<div id="keeptrack-root"></div>';
    vi.spyOn(document.getElementById('keeptrack-root')!, 'clientWidth', 'get').mockReturnValue(width);
  };

  /** Runs the public entry point as a phone, with the helpers unrelated to the logos stubbed out. */
  const runCheckMobileMode = () => {
    vi.spyOn(KeepTrack, 'getInstance').mockReturnValue({ isInitialized: false } as Any);
    vi.spyOn(MobileManager, 'checkIfMobileDevice').mockReturnValue(true);
    vi.spyOn(MobileManager as Any, 'disableDesktopPlugins_').mockImplementation(() => undefined);
    vi.spyOn(MobileManager as Any, 'applyMobileOverrides_').mockImplementation(() => undefined);
    vi.spyOn(MobileManager as Any, 'applyMobileListenersAndLimits_').mockImplementation(() => undefined);
    MobileManager.checkMobileMode();
  };

  it.each([
    ['?santa=follow', true, true],
    ['?santa=1', true, false],
    ['', true, false],
    ['?santa=follow', false, false],
  ] as const)('keeps mobile theming only for direct Santa visits (%s, enabled=%s)', (query, enabled, expected) => {
    const original = window.location.href;
    const plugins = { ...settingsManager.plugins };

    try {
      window.history.replaceState({}, '', '/' + query);
      settingsManager.plugins.SantaTrackerPlugin = enabled;
      settingsManager.plugins.ThemeSwitcher = true;
      (MobileManager as Any).disableDesktopPlugins_();
      expect(settingsManager.plugins.ThemeSwitcher).toBe(expected);
    } finally {
      Object.assign(settingsManager.plugins, plugins);
      window.history.replaceState({}, '', original);
    }
  });

  it('hides logos on a narrow root', () => {
    setRootWidth(300);
    settingsManager.isShowPrimaryLogo = true;
    (MobileManager as Any)['applyMobileLogoSettings_']();
    expect(settingsManager.isShowPrimaryLogo).toBe(false);
    expect(settingsManager.isShowSecondaryLogo).toBe(false);
  });

  it('checkMobileMode on a phone hides the logos on a narrow root and shows no desktop toast', () => {
    const toast = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as Any);
    setRootWidth(300);
    settingsManager.isShowPrimaryLogo = true;
    settingsManager.isShowSecondaryLogo = true;
    runCheckMobileMode();
    expect(settingsManager.isMobileModeEnabled).toBe(true);
    expect(settingsManager.isShowPrimaryLogo).toBe(false);
    expect(settingsManager.isShowSecondaryLogo).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it('checkMobileMode on a phone keeps the logos on a wide root and shows no toast (#640)', () => {
    const toast = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as Any);
    setRootWidth(800);
    settingsManager.isShowPrimaryLogo = true;
    settingsManager.isShowSecondaryLogo = true;
    runCheckMobileMode();
    expect(settingsManager.isMobileModeEnabled).toBe(true);
    expect(settingsManager.isShowPrimaryLogo).toBe(true);
    expect(settingsManager.isShowSecondaryLogo).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  });
});
