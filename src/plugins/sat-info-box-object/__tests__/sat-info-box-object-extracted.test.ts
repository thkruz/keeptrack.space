import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SatInfoBoxObject } from '@app/plugins/sat-info-box-object/sat-info-box-object';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { PayloadStatus, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('SatInfoBoxObject extracted helpers', () => {
  let plugin: SatInfoBoxObject;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const byId = (id: string) => document.getElementById(id) as HTMLElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new SatInfoBoxObject();
    websiteInit(plugin);
    for (const el of document.querySelectorAll('#sat-status, #sat-configuration')) {
      el.remove();
    }
    document.body.insertAdjacentHTML('beforeend', p().createObjectSection_());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveLaunchSite_', () => {
    it('reads a missile origin from the text before the bracket', () => {
      const site = p().resolveLaunchSite_({ isMissile: () => true, desc: 'Silo Alpha (F101)' });

      expect(site.site).toBe('Silo Alpha');
      expect(site.wikiUrl).toBeNull();
      expect(site.launchPad).toBe('Unknown');
    });

    it('falls back to unknown when a missile has no description', () => {
      const site = p().resolveLaunchSite_({ isMissile: () => true });

      expect(site).toEqual({ site: 'Unknown', launchPad: 'Unknown', wikiUrl: null });
    });

    it('uses a long launch site name as is and keeps the pad', () => {
      const site = p().resolveLaunchSite_({ isMissile: () => false, launchSite: 'Vandenberg Space Force Base', launchPad: 'SLC-4E' });

      expect(site).toEqual({ site: 'Vandenberg Space Force Base', launchPad: 'SLC-4E', wikiUrl: null });
    });

    it('resolves a short launch site code through the extractor', () => {
      const site = p().resolveLaunchSite_({ isMissile: () => false, launchSite: 'AFETR', launchPad: 'LC-39' });

      expect(site.launchPad).toBe('LC-39');
      expect(typeof site.site).toBe('string');
      expect(site.site).not.toBe('AFETR');
    });
  });

  describe('updateConfiguration_', () => {
    it('shows the configuration or the unknown text', () => {
      p().updateConfiguration_({ configuration: 'Cubesat 3U' });
      expect(byId('sat-configuration').innerHTML).toBe('Cubesat 3U');

      p().updateConfiguration_({ configuration: '' });
      expect(byId('sat-configuration').innerHTML).toBe('Unknown');
    });
  });

  describe('updateMagnitudesAndConfiguration_', () => {
    it('skips each section its setting turns off', () => {
      const std = vi.spyOn(p(), 'updateStdMag_').mockImplementation(() => undefined);
      const app = vi.spyOn(p(), 'updateApparentMag_').mockImplementation(() => undefined);
      const config = vi.spyOn(p(), 'updateConfiguration_').mockImplementation(() => undefined);
      const plugins = settingsManager.plugins as Record<string, unknown>;
      const before = plugins.SatInfoBoxObject;

      plugins.SatInfoBoxObject = { isShowStdMag: false, isShowAppMag: false, isShowConfiguration: false };
      p().updateMagnitudesAndConfiguration_({});
      expect(std).not.toHaveBeenCalled();
      expect(app).not.toHaveBeenCalled();
      expect(config).not.toHaveBeenCalled();

      plugins.SatInfoBoxObject = {};
      const sat = {};

      p().updateMagnitudesAndConfiguration_(sat);
      expect(std).toHaveBeenCalledWith(sat);
      expect(app).toHaveBeenCalledWith(sat);
      expect(config).toHaveBeenCalledWith(sat);
      plugins.SatInfoBoxObject = before;
    });
  });

  describe('updateSatStatus_', () => {
    const cases: [PayloadStatus, string][] = [
      [PayloadStatus.OPERATIONAL, 'Operational'],
      [PayloadStatus.NONOPERATIONAL, 'Non-Operational'],
      [PayloadStatus.PARTIALLY_OPERATIONAL, 'Partially Operational'],
      [PayloadStatus.EXTENDED_MISSION, 'Extended Mission'],
      [PayloadStatus.BACKUP_STANDBY, 'Backup/Standby'],
      [PayloadStatus.SPARE, 'Spare'],
      [PayloadStatus.UNKNOWN, 'Unknown'],
    ];

    it.each(cases)('writes the text for status %s', (status, text) => {
      p().updateSatStatus_({ type: SpaceObjectType.PAYLOAD, status });
      expect(byId('sat-status').innerHTML).toBe(text);
      expect(byId('sat-status').parentElement?.style.display).toBe('flex');
    });

    it('falls back to unknown for an unrecognised status and hides non-payloads', () => {
      p().updateSatStatus_({ type: SpaceObjectType.PAYLOAD, status: 'zzz' });
      expect(byId('sat-status').innerHTML).toBe('Unknown');
      p().updateSatStatus_({ type: SpaceObjectType.ROCKET_BODY, status: PayloadStatus.OPERATIONAL });
      expect(byId('sat-status').parentElement?.style.display).toBe('none');
    });
  });
});
