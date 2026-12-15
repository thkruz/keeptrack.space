import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SatMath } from '@app/engine/math/sat-math';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { EditSat } from '@app/plugins/edit-sat/edit-sat';
import { pickZoomForApogee } from '@app/plugins/edit-sat/edit-sat-actions';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Sgp4 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { withCameraCommandMocks } from '@test/environment/plugin-api-command-mocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('EditSat gates x7', () => {
  let plugin: EditSat;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const proto = EditSat.prototype as any;

  const input = (id: string) => getEl(`es-${id}`) as HTMLInputElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    // Spies on the prototype before init so the bound listeners wired in uiManagerFinal_ hit them.
    vi.spyOn(proto, 'editSatNewTleClick_').mockImplementation(() => undefined);
    vi.spyOn(proto, 'editSatSubmit_').mockImplementation(() => undefined);
    vi.spyOn(proto, 'editSatReset_').mockImplementation(() => undefined);
    vi.spyOn(proto, 'editSatSaveClick_').mockImplementation(() => undefined);
    vi.spyOn(proto, 'doReaderActions_').mockImplementation(() => undefined);
    plugin = new EditSat();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('getKeyboardShortcuts', () => {
    const run = (cameraType: CameraType) => {
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType } as never);
      const click = vi.spyOn(plugin, 'bottomMenuClicked').mockImplementation(() => undefined);

      plugin.getKeyboardShortcuts()[0].callback();

      return click;
    };

    it('registers plain Shift+E without ctrl', () => {
      const [sc] = plugin.getKeyboardShortcuts();

      expect(sc.key).toBe('E');
      expect(sc.ctrl).toBe(false);
    });

    it('is blocked in first person and astronomy cameras', () => {
      expect(run(CameraType.FPS)).not.toHaveBeenCalled();
      expect(run(CameraType.SATELLITE_FIRST_PERSON)).not.toHaveBeenCalled();
      expect(run(CameraType.ASTRONOMY)).not.toHaveBeenCalled();
    });

    it('toggles the menu in other cameras', () => {
      expect(run(CameraType.FIXED_TO_SAT)).toHaveBeenCalledTimes(1);
    });
  });

  describe('uiManagerFinal_ wiring', () => {
    it('adds the v13 card class to the menu root', () => {
      expect(getEl('editSat-menu')!.classList.contains('kt-ui-v13')).toBe(true);
    });

    it('routes the new-TLE, reset and save buttons to their handlers', () => {
      getEl('editSat-newTLE')!.click();
      expect(proto.editSatNewTleClick_).toHaveBeenCalledTimes(1);
      getEl('editSat-reset')!.click();
      expect(proto.editSatReset_).toHaveBeenCalledTimes(1);
      getEl('editSat-save')!.click();
      expect(proto.editSatSaveClick_).toHaveBeenCalledTimes(1);
    });

    it('submits through editSatSubmit_ and prevents the native form submit', () => {
      const evt = new Event('submit', { cancelable: true });

      getEl('editSat-menu-form')!.dispatchEvent(evt);
      expect(evt.defaultPrevented).toBe(true);
      expect(proto.editSatSubmit_).toHaveBeenCalledTimes(1);
    });

    it('open button plays a sound and clicks the hidden file input', () => {
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      const fileClick = vi.spyOn(getEl('editSat-file')!, 'click').mockImplementation(() => undefined);

      getEl('editSat-open')!.click();
      expect(play).toHaveBeenCalledTimes(1);
      expect(fileClick).toHaveBeenCalledTimes(1);
    });

    it('file change reads the file, prevents default and clears the input on the next tick', () => {
      vi.useFakeTimers();
      const file = getEl('editSat-file') as HTMLInputElement;
      const evt = new Event('change', { cancelable: true });

      Object.defineProperty(file, 'value', { value: 'x.tle', writable: true, configurable: true });
      file.dispatchEvent(evt);
      expect(proto.doReaderActions_).toHaveBeenCalledTimes(1);
      expect(evt.defaultPrevented).toBe(true);
      expect(file.value).toBe('x.tle');
      vi.advanceTimersByTime(1);
      expect(file.value).toBe('');
    });

    it('file change does nothing without FileReader support', () => {
      const saved = window.FileReader;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).FileReader = undefined;
      const evt = new Event('change', { cancelable: true });

      getEl('editSat-file')!.dispatchEvent(evt);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).FileReader = saved;
      expect(proto.doReaderActions_).not.toHaveBeenCalled();
      expect(evt.defaultPrevented).toBe(false);
    });

    it('clicking the error banner hides it', () => {
      const err = getEl('es-error')!;

      err.style.display = 'block';
      err.click();
      expect(err.style.display).toBe('none');
    });
  });

  describe('period and mean motion converters', () => {
    it('derives mean motion from a period', () => {
      input('per').value = '90';
      input('per').dispatchEvent(new Event('change'));
      expect(input('meanmo').value).toBe('16.0000');
    });

    it('derives a period from mean motion', () => {
      input('meanmo').value = '15.5';
      input('meanmo').dispatchEvent(new Event('change'));
      expect(input('per').value).toBe((1440 / 15.5).toFixed(4));
    });

    it('leaves the other field alone when the edited one is cleared', () => {
      input('meanmo').value = '12.0000';
      input('per').value = '';
      input('per').dispatchEvent(new Event('change'));
      expect(input('meanmo').value).toBe('12.0000');

      input('per').value = '120.0000';
      input('meanmo').value = '';
      input('meanmo').dispatchEvent(new Event('change'));
      expect(input('per').value).toBe('120.0000');
    });
  });

  describe('addJs selectSatData handler', () => {
    const emit = (obj: unknown) => EventBus.getInstance().emit(EventBusEvent.selectSatData, obj as never, 0);

    it('closes an open menu and disables the icon when the selection is cleared', () => {
      p().isMenuButtonActive = true;
      const close = vi.spyOn(plugin, 'closeSideMenu').mockImplementation(() => undefined);
      const unsel = vi.spyOn(plugin, 'setBottomIconToUnselected').mockImplementation(() => undefined);
      const dis = vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);

      emit(null);
      expect(close).toHaveBeenCalledTimes(1);
      expect(unsel).toHaveBeenCalled();
      expect(dis).toHaveBeenCalled();
    });

    it('does not close a menu that is not open', () => {
      p().isMenuButtonActive = false;
      const close = vi.spyOn(plugin, 'closeSideMenu').mockImplementation(() => undefined);
      const dis = vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);

      emit({ notASatellite: true });
      expect(close).not.toHaveBeenCalled();
      expect(dis).toHaveBeenCalled();
    });

    it('repopulates only when the open menu shows a different satellite', () => {
      p().isMenuButtonActive = true;
      const populate = vi.spyOn(p(), 'populateSideMenu_').mockImplementation(() => undefined);

      input('scc').value = defaultSat.sccNum;
      emit(defaultSat);
      expect(populate).not.toHaveBeenCalled();

      input('scc').value = '99999';
      emit(defaultSat);
      expect(populate).toHaveBeenCalledTimes(1);

      p().isMenuButtonActive = false;
      emit(defaultSat);
      expect(populate).toHaveBeenCalledTimes(1);
    });
  });

  describe('editSatNewTleClickFadeIn_', () => {
    const toast = vi.fn();
    const sendSatEdit = vi.fn();
    const catalog = { sccNum2Id: vi.fn(), getObject: vi.fn(), seedDotPosition: vi.fn(), satCruncherThread: { sendSatEdit } };
    const camera = { state: { isAutoPitchYawToTarget: true } };

    beforeEach(() => {
      toast.mockReset();
      sendSatEdit.mockReset();
      catalog.sccNum2Id.mockReset().mockReturnValue(7);
      catalog.getObject.mockReset().mockReturnValue(defaultSat);
      camera.state.isAutoPitchYawToTarget = true;
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ changeOrbitBufferData: vi.fn() } as never);
      input('scc').value = ' 25544 ';
      input('country').value = 'US';
    });

    it('stops when the catalog has no such scc', () => {
      catalog.sccNum2Id.mockReturnValue(null);
      p().editSatNewTleClickFadeIn_();
      expect(catalog.sccNum2Id).toHaveBeenCalledWith('25544');
      expect(catalog.getObject).not.toHaveBeenCalled();
    });

    it('stops when the object is not a satellite', () => {
      catalog.getObject.mockReturnValue({ isSatellite: () => false });
      p().editSatNewTleClickFadeIn_();
      expect(camera.state.isAutoPitchYawToTarget).toBe(true);
    });

    it('toasts the error when re-epoching fails', () => {
      vi.spyOn(defaultSat, 'eci').mockReturnValue(null as never);
      p().editSatNewTleClickFadeIn_();
      expect(camera.state.isAutoPitchYawToTarget).toBe(false);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][2]).toBe(true);
      expect(sendSatEdit).not.toHaveBeenCalled();
    });

    it('toasts a propagation failure when the new TLE is not applied', () => {
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(0);
      p().editSatNewTleClickFadeIn_();
      expect(sendSatEdit).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it('applies the re-epoched TLE, clears the preview and repopulates the form', () => {
      const populate = vi.spyOn(p(), 'populateFormFields_').mockImplementation(() => undefined);
      const clear = vi.spyOn(p().orbitPreview_, 'clear').mockImplementation(() => undefined);

      p().editSatNewTleClickFadeIn_();
      expect(sendSatEdit).toHaveBeenCalledWith(7, expect.any(String), expect.any(String), true);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(populate).toHaveBeenCalledWith(defaultSat);
      expect(toast).not.toHaveBeenCalled();
    });

    it('reports exceptions through errorManager.warn', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      catalog.sccNum2Id.mockImplementation(() => {
        throw new Error('boom');
      });
      p().editSatNewTleClickFadeIn_();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('editSatSubmit_', () => {
    const sendSatEdit = vi.fn();
    const catalog = { sccNum2Id: vi.fn(), getObject: vi.fn(), seedDotPosition: vi.fn(), satCruncherThread: { sendSatEdit } };
    const toast = vi.fn();
    const camera = withCameraCommandMocks({ state: { zoomTarget: 0 } });
    const sat = defaultSat;

    beforeEach(() => {
      proto.editSatSubmit_.mockRestore();
      sendSatEdit.mockReset();
      catalog.sccNum2Id.mockReset().mockReturnValue(3);
      catalog.getObject.mockReset().mockReturnValue(sat);
      toast.mockReset();
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ changeOrbitBufferData: vi.fn() } as never);
      p().populateFormFields_(sat);
      input('scc').value = ` ${sat.sccNum} `;
    });

    it('shows an error and logs when the scc is unknown', () => {
      catalog.sccNum2Id.mockReturnValue(null);
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      p().editSatSubmit_();
      expect(info).toHaveBeenCalledTimes(1);
      expect(getEl('es-error')!.style.display).toBe('block');
    });

    it('ignores objects that are not satellites', () => {
      catalog.getObject.mockReturnValue({ isSatellite: () => false });
      p().editSatSubmit_();
      expect(sendSatEdit).not.toHaveBeenCalled();
    });

    it('shows an error and a toast when the orbit is too low', () => {
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(0);
      p().editSatSubmit_();
      expect(getEl('es-error')!.style.display).toBe('block');
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it('shows only the inline error on a satrec error', () => {
      vi.spyOn(Sgp4, 'createSatrec').mockImplementation(() => {
        throw new Error('bad tle');
      });
      vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);
      p().editSatSubmit_();
      expect(getEl('es-error')!.style.display).toBe('block');
      expect(toast).not.toHaveBeenCalled();
    });

    it('applies the edit, sets the zoom, repopulates and announces the action', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');
      const populate = vi.spyOn(p(), 'populateFormFields_').mockImplementation(() => undefined);
      const clear = vi.spyOn(p().orbitPreview_, 'clear').mockImplementation(() => undefined);

      p().editSatSubmit_();
      expect(sendSatEdit).toHaveBeenCalledWith(3, expect.any(String), expect.any(String), true);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(camera.state.zoomTarget).toBe(pickZoomForApogee(sat.apogee));
      expect(populate).toHaveBeenCalledWith(sat);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, 'EditSat', { satId: sat.id });
    });
  });
});
