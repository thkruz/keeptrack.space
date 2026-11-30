/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private helpers directly. */
import { BottomMenu } from '@app/app/ui/bottom-menu';
import { CameraControlWidget } from '@app/app/ui/camera-control-widget';
import { HoverManager } from '@app/app/ui/hover-manager';
import { MobileManager } from '@app/app/ui/mobileManager';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SpaceObjectType } from '@ootk/src/main';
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
  const p = () => widget as Any;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.insertAdjacentHTML('beforeend', '<div id="canvas-holder"></div>');
    widget = CameraControlWidget.getInstance();
    widget.init();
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
  const p = () => hm as Any;

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.enableHoverOverlay = true;
    hm = new HoverManager();
    hm.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    expect(p().satHoverBoxNode3.innerHTML).toBe('Cobra (L)');
    p().sensor_({ name: 'T', type: SpaceObjectType.OPTICAL, system: 'Tele', freqBand: 'L' });
    expect(p().satHoverBoxNode3.innerHTML).toBe('Tele');
    p().sensor_({ name: 'U', type: SpaceObjectType.OPTICAL });
    expect(p().satHoverBoxNode3.innerHTML).not.toBe('');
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

describe('MobileManager logo settings (j2)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides logos on a narrow root', () => {
    document.body.innerHTML = '<div id="keeptrack-root"></div>';
    vi.spyOn(document.getElementById('keeptrack-root')!, 'clientWidth', 'get').mockReturnValue(300);
    settingsManager.isShowPrimaryLogo = true;
    (MobileManager as Any)['applyMobileLogoSettings_']();
    expect(settingsManager.isShowPrimaryLogo).toBe(false);
    expect(settingsManager.isShowSecondaryLogo).toBe(false);
  });

  it('toasts on a wide desktop root and stays quiet in mobile mode', () => {
    const toast = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as Any);
    document.body.innerHTML = '<div id="keeptrack-root"></div>';
    vi.spyOn(document.getElementById('keeptrack-root')!, 'clientWidth', 'get').mockReturnValue(800);
    settingsManager.isMobileModeEnabled = false;
    (MobileManager as Any)['applyMobileLogoSettings_']();
    expect(toast).toHaveBeenCalledTimes(1);
    settingsManager.isMobileModeEnabled = true;
    (MobileManager as Any)['applyMobileLogoSettings_']();
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
