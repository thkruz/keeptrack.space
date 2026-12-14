import { errorManagerInstance } from '@app/engine/utils/errorManager';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SatInfoBoxObject } from '@app/plugins/sat-info-box-object/sat-info-box-object';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('SatInfoBoxObject gates y2', () => {
  let plugin: SatInfoBoxObject;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const text = (id: string) => document.getElementById(id)?.innerHTML ?? null;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new SatInfoBoxObject();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('createObjectSection_', () => {
    const render = (flags: Record<string, boolean | undefined>) => {
      settingsManager.plugins.SatInfoBoxObject = { ...flags } as never;
      const host = document.createElement('div');

      host.innerHTML = p().createObjectSection_();

      return host;
    };

    it('includes every optional row by default', () => {
      const host = render({});

      for (const id of ['sat-vehicle', 'sat-configuration', 'sat-stdmag-row', 'sat-appmag-row', 'sat-rcs', 'sat-type']) {
        expect(host.querySelector(`#${id}`), id).not.toBeNull();
      }
    });

    it('leaves out each optional row when its flag is false', () => {
      const host = render({ isShowLaunchVehicle: false, isShowConfiguration: false, isShowStdMag: false, isShowAppMag: false });

      expect(host.querySelector('#sat-vehicle')).toBeNull();
      expect(host.querySelector('#sat-configuration')).toBeNull();
      expect(host.querySelector('#sat-stdmag-row')).toBeNull();
      expect(host.querySelector('#sat-appmag-row')).toBeNull();
      expect(host.querySelector('#sat-rcs')).not.toBeNull();
    });

    it('works when the plugin has no settings at all', () => {
      settingsManager.plugins.SatInfoBoxObject = undefined as never;
      const host = document.createElement('div');

      host.innerHTML = p().createObjectSection_();

      expect(host.querySelector('#sat-vehicle')).not.toBeNull();
    });
  });

  describe('updateSatType_', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id="sat-type"></div>');
    });

    afterEach(() => {
      document.querySelectorAll('#sat-type').forEach((el) => el.remove());
    });

    it.each([
      [SpaceObjectType.UNKNOWN, 'SatInfoBoxObject.Type.unknown'],
      [SpaceObjectType.PAYLOAD, 'SatInfoBoxObject.Type.payload'],
      [SpaceObjectType.ROCKET_BODY, 'SatInfoBoxObject.Type.rocketBody'],
      [SpaceObjectType.DEBRIS, 'SatInfoBoxObject.Type.debris'],
      [SpaceObjectType.SPECIAL, 'SatInfoBoxObject.Type.special'],
    ])('writes the label for type %s', async (type, key) => {
      const { t7e } = await import('@app/engine/locales/keys');

      p().updateSatType_({ type, isMissile: () => false });

      expect(text('sat-type')).toBe(t7e(key as Parameters<typeof t7e>[0]));
    });

    it('labels a missile when the type is otherwise unmatched', async () => {
      const { t7e } = await import('@app/engine/locales/keys');

      p().updateSatType_({ type: SpaceObjectType.MOON, isMissile: () => true });

      expect(text('sat-type')).toBe(t7e('SatInfoBoxObject.Type.missile'));
    });

    it('leaves the label alone for any other type', () => {
      document.getElementById('sat-type')!.innerHTML = 'before';

      p().updateSatType_({ type: SpaceObjectType.MOON, isMissile: () => false });

      expect(text('sat-type')).toBe('before');
    });

    it('does nothing when the element is missing', () => {
      document.querySelectorAll('#sat-type').forEach((el) => el.remove());
      // getEl throws on a missing id under node; the browser path returns null.
      vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      p().updateSatType_({ type: SpaceObjectType.PAYLOAD, isMissile: () => false });

      expect(debug).toHaveBeenCalledWith('sat-type element not found');
    });
  });

  describe('updateRcsData_', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id="sat-rcs"></div>');
      settingsManager.plugins.SatInfoBoxObject = { isEstimateRcs: false } as never;
    });

    afterEach(() => {
      document.querySelectorAll('#sat-rcs').forEach((el) => el.remove());
    });

    const rcsEl = () => document.getElementById('sat-rcs')!;

    it('does nothing when the element is missing', () => {
      document.querySelectorAll('#sat-rcs').forEach((el) => el.remove());
      // getEl throws on a missing id under node; the browser path returns null.
      vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      p().updateRcsData_({ rcs: 1 });

      expect(debug).toHaveBeenCalledWith('sat-rcs element not found');
    });

    it('shows the literal catalog value when estimation is off', () => {
      p().updateRcsData_({ rcs: 2 });

      expect(rcsEl().innerHTML).toBe('2 m<sup>2</sup>');
      expect(rcsEl().getAttribute('kt-tooltip')).toBe('3.01 dBsm');
    });

    it('shows Unknown when estimation is off and the catalog has no number', () => {
      p().updateRcsData_({ rcs: null });

      expect(rcsEl().innerHTML).not.toContain('m<sup>');
      expect(rcsEl().getAttribute('kt-tooltip')).toBe(rcsEl().innerHTML);
      p().updateRcsData_({ rcs: Number.NaN });
      expect(rcsEl().innerHTML).not.toContain('m<sup>');
    });

    describe('with estimation on', () => {
      beforeEach(() => {
        settingsManager.plugins.SatInfoBoxObject = { isEstimateRcs: true } as never;
        vi.spyOn(p(), 'getRcsStats_').mockReturnValue(undefined);
      });

      it('prints a catalog value with four decimals and no estimate suffix', () => {
        p().updateRcsData_({ rcs: 2, sccNum: '99999' });

        expect(rcsEl().innerHTML).toBe('2.0000 m<sup>2</sup>');
        expect(rcsEl().getAttribute('kt-tooltip')).toBe('3.01 dBsm');
      });

      it('marks an estimated value and names its source in the tooltip', () => {
        p().updateRcsData_({ rcs: null, diameter: '2', length: '4', sccNum: '99999', type: SpaceObjectType.PAYLOAD });

        expect(rcsEl().innerHTML).toContain('m<sup>2</sup> ');
        expect(rcsEl().getAttribute('kt-tooltip')).toMatch(/dBsm \(.+\)$/u);
      });

      it('shows Unknown when nothing can be estimated', () => {
        p().updateRcsData_({ rcs: null, sccNum: '99999', type: SpaceObjectType.DEBRIS });

        expect(rcsEl().innerHTML).not.toContain('m<sup>');
        expect(rcsEl().getAttribute('kt-tooltip')).toBe(rcsEl().innerHTML);
      });
    });
  });
});
