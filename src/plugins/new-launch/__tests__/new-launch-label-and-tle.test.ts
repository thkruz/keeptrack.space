import { getEl } from '@app/engine/utils/get-el';
import { NewLaunch } from '@app/plugins/new-launch/new-launch';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Degrees } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const { rv2tleSpy } = vi.hoisted(() => ({ rv2tleSpy: { fn: null as null | ((...a: unknown[]) => unknown) } }));

vi.mock('@ootk/src/main', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ootk/src/main')>();

  return {
    ...actual,
    rv2tle: (...args: Parameters<typeof actual.rv2tle>) => (rv2tleSpy.fn ? (rv2tleSpy.fn(...args) as ReturnType<typeof actual.rv2tle>) : actual.rv2tle(...args)),
  };
});

describe('NewLaunch setActionLabel_ and buildLaunchTle_', () => {
  let plugin: NewLaunch;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    rv2tleSpy.fn = null;
    setupStandardEnvironment([SelectSatManager]);
    plugin = new NewLaunch();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('setActionLabel_', () => {
    it('writes into the kt-action-label span and keeps the surrounding markup', () => {
      p().setActionLabel_('newLaunch-menu-submit', 'Go now');

      const btn = getEl('newLaunch-menu-submit')!;

      expect(btn.querySelector('.kt-action-label')!.textContent).toBe('Go now');
      expect(btn.children.length).toBeGreaterThan(0);
    });

    it('falls back to the button text when there is no label span', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="plain-btn"><b>old</b></button>');
      p().setActionLabel_('plain-btn', 'New text');

      expect(getEl('plain-btn')!.textContent).toBe('New text');
      expect(getEl('plain-btn')!.children.length).toBe(0);
    });

    it('surfaces the not-found error from getEl for an unknown button id', () => {
      expect(() => p().setActionLabel_('no-such-button', 'x')).toThrow(/not found|undefined/u);
    });
  });

  describe('buildLaunchTle_', () => {
    const when = new Date('2025-03-01T12:00:00.000Z');
    const build = (lat: number, lon: number, dir: 'N' | 'S' = 'N') => p().buildLaunchTle_(defaultSat, lat as Degrees, lon as Degrees, dir, when);

    it('returns a valid TLE pair that keeps the nominal satellite catalog number', () => {
      const out = build(28.5, -80.6);

      expect(out[0]).not.toBe('Error');
      expect(out[0]).toHaveLength(69);
      expect(out[1]).toHaveLength(69);
      expect(out[0].substring(0, 2)).toBe('1 ');
      expect(out[0].substring(2, 7)).toBe(defaultSat.tle1.substring(2, 7));
      expect(out[1].substring(2, 7)).toBe(defaultSat.tle1.substring(2, 7));
    });

    it('fits both ascending and descending launches', () => {
      expect(build(10, 20, 'N')[0]).not.toBe('Error');
      expect(build(10, 20, 'S')[0]).not.toBe('Error');
    });

    it('reports an unreachable latitude for the satellite inclination', () => {
      const out = build(defaultSat.inclination + 20 > 89 ? 89.9 : defaultSat.inclination + 20, 0);

      expect(out[0]).toBe('Error');
      expect(out[1]).toMatch(/inclination/iu);
    });

    it('reports a fit failure when the TLE fit does not converge', () => {
      rv2tleSpy.fn = () => null;
      const out = build(28.5, -80.6);

      expect(out[0]).toBe('Error');
      expect(out[1]).toMatch(/fit an orbit/iu);
    });
  });
});
