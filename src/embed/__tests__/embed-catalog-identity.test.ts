import { beforeEach, describe, expect, it } from 'vitest';
import { EmbedCatalog } from '../embed-catalog';
import { FakeEngine, GOOD_TLE1, GOOD_TLE2 } from './fake-engine';

const o = (hostId: string, extra = {}) => ({ hostId, name: `N ${hostId}`, tle1: GOOD_TLE1, tle2: GOOD_TLE2, ...extra });

describe('EmbedCatalog identity change (removeOne_)', () => {
  describe('scenario mode', () => {
    let engine: FakeEngine;
    let cat: EmbedCatalog;

    beforeEach(() => {
      engine = new FakeEngine('scenario');
      cat = new EmbedCatalog(engine);
    });

    it('releases the old slot and re-adds when the NORAD changes', () => {
      cat.upsert([o('a', { norad: '11111' })]);
      const first = cat.resolveRef({ hostId: 'a' });

      engine.releaseCalls.length = 0;
      const res = cat.upsert([o('a', { norad: '22222' })]);

      expect(res[0]).toEqual({ hostId: 'a', ok: true, action: 'added' });
      expect(engine.releaseCalls.flat()).toContain(first);
      expect(cat.resolveRef({ norad: '22222' })).toBe(cat.resolveRef({ hostId: 'a' }));
      expect(cat.resolveRef({ norad: '11111' })).toBeNull();
      expect(cat.listHostObjects()).toHaveLength(1);
    });

    it('treats dropping the NORAD as an identity change', () => {
      cat.upsert([o('a', { norad: '11111' })]);
      cat.upsert([o('a')]);

      expect(cat.resolveRef({ norad: '11111' })).toBeNull();
      expect(cat.resolveRef({ hostId: 'a' })).not.toBeNull();
    });
  });

  describe('full catalog mode', () => {
    let engine: FakeEngine;
    let cat: EmbedCatalog;
    const catalogTle1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
    const catalogTle2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

    beforeEach(() => {
      engine = new FakeEngine('full');
      engine.objects.set(7, { id: 7, name: 'ISS', norad: '25544', tle1: catalogTle1, tle2: catalogTle2 });
      cat = new EmbedCatalog(engine);
    });

    it('reverts the overridden catalog object when the host switches it to a fictional object', () => {
      cat.upsert([o('iss', { norad: '25544' })]);
      expect(engine.objects.get(7)?.tle1).toBe(GOOD_TLE1);

      const res = cat.upsert([o('iss')]);

      expect(res[0]).toEqual({ hostId: 'iss', ok: true, action: 'added' });
      // the catalog object got its original elements back instead of being released
      expect(engine.objects.get(7)).toMatchObject({ name: 'ISS', tle1: catalogTle1, tle2: catalogTle2 });
      expect(cat.resolveRef({ hostId: 'iss' })).not.toBe(7);
    });
  });
});
