import { UrlManager } from '@app/app/input/url-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* Direct tests for the share-URL helpers split out of getShareUrl. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Url = UrlManager as any;
const RAD2DEG = 180 / Math.PI;

describe('UrlManager share-URL helpers', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    Url.selectedSat_ = null;
    vi.restoreAllMocks();
  });

  describe('pushCameraParams_', () => {
    const cam = (s: Record<string, number>) => ({ state: { ftsPitch: 0, ftsYaw: 0, camPitch: 0, camYaw: 0, ...s } });

    it('uses the fixed-to-sat angles when a satellite param exists and they are away from zero', () => {
      const out: string[] = [];

      Url.pushCameraParams_(out, cam({ ftsPitch: 0.5, ftsYaw: -0.25 }), '25544');

      expect(out).toEqual([`pitch=${(0.5 * RAD2DEG).toFixed(3)}`, `yaw=${(-0.25 * RAD2DEG).toFixed(3)}`]);
    });

    it('writes nothing when the orbit angles are near zero', () => {
      const out: string[] = [];

      Url.pushCameraParams_(out, cam({ camPitch: 0.005, camYaw: -0.005 }), null);

      expect(out).toEqual([]);
    });

    it('uses the fixed-to-sat angles when only one is near zero, and the orbit angles when both are', () => {
      const out: string[] = [];

      Url.pushCameraParams_(out, cam({ ftsPitch: 0.5, ftsYaw: 0, camPitch: 1, camYaw: 2 }), '25544');
      expect(out).toEqual([`pitch=${(0.5 * RAD2DEG).toFixed(3)}`, `yaw=${(0).toFixed(3)}`]);

      const out2: string[] = [];

      Url.pushCameraParams_(out2, cam({ ftsPitch: 0.01, ftsYaw: 0.01, camPitch: 1, camYaw: 2 }), '25544');
      expect(out2).toEqual([`pitch=${(1 * RAD2DEG).toFixed(3)}`, `yaw=${(2 * RAD2DEG).toFixed(3)}`]);
    });
  });

  describe('pushExtendedParams_', () => {
    const mockScheme = (id: string) => vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ currentColorScheme: { id } } as never);

    it('writes nothing for the default state', () => {
      mockScheme('ObjectTypeColorScheme');
      settingsManager.isEnableJscCatalog = true;
      settingsManager.isOrbitCruncherInEcf = false;
      settingsManager.isDisableSensors = false;
      settingsManager.isDisableLaunchSites = false;
      settingsManager.isDisableBottomMenu = false;
      const out: string[] = [];

      Url.pushExtendedParams_(out, { state: { camDistBuffer: 5 } });

      expect(out).toEqual([]);
    });

    it('writes every flag when all are set', () => {
      mockScheme('ObjectTypeColorScheme');
      settingsManager.isEnableJscCatalog = false;
      settingsManager.isOrbitCruncherInEcf = true;
      settingsManager.numberOfEcfOrbitsToDraw = 3;
      settingsManager.isDisableSensors = true;
      settingsManager.isDisableLaunchSites = true;
      settingsManager.isDisableBottomMenu = true;
      Url.selectedSat_ = {};
      const out: string[] = [];

      Url.pushExtendedParams_(out, { state: { camDistBuffer: 5 } });

      expect(out).toEqual(['vimpel=false', 'camDistBuffer=5', 'ecf=3', 'sensors=false', 'launchSites=false', 'bottomMenu=false']);
    });

    it('writes the colour shorthand for a non-default scheme and skips ecf when it draws one orbit', () => {
      const [shorthand, id] = Object.entries(Url.colorSchemeDefinitions_).find(([key]) => key === 'country') as [string, string];

      mockScheme(id);
      settingsManager.isEnableJscCatalog = true;
      settingsManager.isOrbitCruncherInEcf = true;
      settingsManager.numberOfEcfOrbitsToDraw = 1;
      const out: string[] = [];

      Url.pushExtendedParams_(out, { state: { camDistBuffer: 5 } });

      expect(out).toContain(`color=${shorthand}`);
      expect(out.some((s) => s.startsWith('ecf='))).toBe(false);
    });
  });

  describe('dropHeavyParams_', () => {
    const base = 'https://example.test/';
    const longValue = 'x'.repeat(Url.MAX_URL_LENGTH_ + 10);

    it('stops dropping once the url is short enough', () => {
      const slices = ['tle=a', 'search=b', 'keep=1'];
      const url = Url.dropHeavyParams_(`${base}?${slices.join('&')}`, base, slices);

      expect(slices).toEqual(['search=b', 'keep=1']);
      expect(url).toBe(`${base}?search=b&keep=1`);
    });

    it('keeps dropping while the url stays too long and ends at the bare base', () => {
      const slices = [`tle=${longValue}`, `external-only=${longValue}`, `search=${longValue}`, `limitSats=${longValue}`, `bp=${longValue}`];
      const url = Url.dropHeavyParams_(`${base}?${slices.join('&')}`, base, slices);

      expect(slices).toEqual([]);
      expect(url).toBe(base);
    });

    it('matches the url-encoded key form and leaves other params alone', () => {
      const slices = ['tle%3Dencoded', 'keep=1'];
      const url = Url.dropHeavyParams_(`${base}?${slices.join('&')}`, base, slices);

      expect(slices).toEqual(['keep=1']);
      expect(url).toBe(`${base}?keep=1`);
    });

    it('returns the url unchanged when nothing heavy is present', () => {
      const slices = ['keep=1'];

      expect(Url.dropHeavyParams_(`${base}?keep=1`, base, slices)).toBe(`${base}?keep=1`);
      expect(slices).toEqual(['keep=1']);
    });
  });
});
