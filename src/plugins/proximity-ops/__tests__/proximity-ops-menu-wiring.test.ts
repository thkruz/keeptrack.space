/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { getEl } from '@app/engine/utils/get-el';
import { ProximityOps, ProximityOpsEvent } from '@app/plugins/proximity-ops/proximity-ops';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const rpoEvent = (over: Partial<ProximityOpsEvent> = {}): ProximityOpsEvent => ({
  sat1Id: 0,
  sat1SccNum: '00005',
  sat1Name: 'ISS',
  sat2Id: 1,
  sat2SccNum: '25544',
  sat2Name: 'TIANGONG',
  date: new Date('2026-05-31T00:00:00.000Z'),
  ric: { position: { x: 1, y: 2, z: 3 }, velocity: { x: 0.1, y: 0.2, z: 0.3 } },
  dist: 12.34,
  vel: 0.56,
  pc: null,
  ...over,
});

describe('ProximityOps menu wiring', () => {
  let plugin: ProximityOps;
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new ProximityOps();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('results table click handler', () => {
    const table = () => getEl('proximity-ops-table') as HTMLElement;

    const click = (html: string, selector: string): void => {
      table().innerHTML = html;
      (table().querySelector(selector) as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };

    it('sorts by the header key when a sortable header cell is clicked', () => {
      const sort = vi.spyOn(p(), 'onSortHeaderClicked_').mockImplementation(() => undefined);

      click('<table><thead><tr><th data-sort-key="dist"><span id="x">Dist</span></th></tr></thead></table>', '#x');

      expect(sort).toHaveBeenCalledWith('dist');
    });

    it('jumps to the encounter of the clicked row', () => {
      const clicked = vi.spyOn(p(), 'onEventClicked_').mockImplementation(() => undefined);
      const events = [rpoEvent({ sat1Id: 10 }), rpoEvent({ sat1Id: 11 })];

      p().RPOs = events;
      click('<table><tbody><tr data-row="1"><td id="x">c</td></tr></tbody></table>', '#x');

      expect(clicked).toHaveBeenCalledTimes(1);
      expect(clicked).toHaveBeenCalledWith(events[1]);
    });

    it('ignores a row whose index is not a number', () => {
      const clicked = vi.spyOn(p(), 'onEventClicked_').mockImplementation(() => undefined);

      p().RPOs = [rpoEvent()];
      click('<table><tbody><tr data-row="abc"><td id="x">c</td></tr></tbody></table>', '#x');

      expect(clicked).not.toHaveBeenCalled();
    });

    it('ignores a row index with no stored event', () => {
      const clicked = vi.spyOn(p(), 'onEventClicked_').mockImplementation(() => undefined);

      p().RPOs = [rpoEvent()];
      click('<table><tbody><tr data-row="5"><td id="x">c</td></tr></tbody></table>', '#x');

      expect(clicked).not.toHaveBeenCalled();
    });

    it('ignores a click outside any header or row', () => {
      const clicked = vi.spyOn(p(), 'onEventClicked_').mockImplementation(() => undefined);
      const sort = vi.spyOn(p(), 'onSortHeaderClicked_').mockImplementation(() => undefined);

      click('<div id="x">nothing</div>', '#x');

      expect(clicked).not.toHaveBeenCalled();
      expect(sort).not.toHaveBeenCalled();
    });
  });

  describe('orbit type and all-vs-all linkage', () => {
    const type = () => getEl('proximity-ops-type') as HTMLSelectElement;
    const ava = () => getEl('proximity-ops-ava') as HTMLInputElement;

    it('checking all-vs-all forces GEO and disables the orbit type', () => {
      type().value = 'LEO';
      ava().checked = true;
      ava().dispatchEvent(new Event('change'));

      expect(type().value).toBe('GEO');
      expect(type().getAttribute('disabled')).toBe('true');
    });

    it('unchecking all-vs-all re-enables the orbit type', () => {
      ava().checked = true;
      ava().dispatchEvent(new Event('change'));
      ava().checked = false;
      ava().dispatchEvent(new Event('change'));

      expect(type().hasAttribute('disabled')).toBe(false);
    });

    it('choosing a non-GEO orbit type clears an all-vs-all that was checked', () => {
      ava().checked = true;
      type().value = 'LEO';
      type().dispatchEvent(new Event('change'));

      expect(ava().checked).toBe(false);
      expect(type().hasAttribute('disabled')).toBe(false);
    });

    it('keeps all-vs-all checked while the orbit type stays GEO', () => {
      ava().checked = true;
      type().value = 'GEO';
      type().dispatchEvent(new Event('change'));

      expect(ava().checked).toBe(true);
    });
  });

  describe('restoreInputs_', () => {
    it('applies every stored field, ignoring an invalid orbit type', () => {
      PersistenceManager.getInstance().saveItem(
        StorageKey.PROXIMITY_OPS_SETTINGS,
        JSON.stringify({ maxDis: '77', maxVel: '0.9', duration: '5', type: 'MEO', payloadOnly: true, noVimpel: false, ava: false })
      );
      (getEl('proximity-ops-type') as HTMLInputElement).value = 'LEO';

      p().restoreInputs_();

      expect((getEl('proximity-ops-maxDis') as HTMLInputElement).value).toBe('77');
      expect((getEl('proximity-ops-maxVel') as HTMLInputElement).value).toBe('0.9');
      expect((getEl('proximity-ops-duration') as HTMLInputElement).value).toBe('5');
      expect((getEl('proximity-ops-type') as HTMLInputElement).value).toBe('LEO');
      expect((getEl('proximity-ops-payload-only') as HTMLInputElement).checked).toBe(true);
      expect((getEl('proximity-ops-no-vimpel') as HTMLInputElement).checked).toBe(false);
    });

    it('leaves fields untouched when the stored value has the wrong type', () => {
      PersistenceManager.getInstance().saveItem(StorageKey.PROXIMITY_OPS_SETTINGS, JSON.stringify({ maxDis: 5, payloadOnly: 'yes' }));
      (getEl('proximity-ops-maxDis') as HTMLInputElement).value = '123';
      (getEl('proximity-ops-payload-only') as HTMLInputElement).checked = false;

      p().restoreInputs_();

      expect((getEl('proximity-ops-maxDis') as HTMLInputElement).value).toBe('123');
      expect((getEl('proximity-ops-payload-only') as HTMLInputElement).checked).toBe(false);
    });
  });

  describe('findSatsById_ LEO neighbours', () => {
    const lowSat = (over: Record<string, unknown>) =>
      Object.assign(Object.create(Object.getPrototypeOf(defaultSat)), defaultSat, {
        tle1: '1 ...',
        inclination: 51.6,
        normalizeRaan: () => 100,
        ...over,
      });

    it('keeps only same-plane satellites other than the primary and puts the primary first', () => {
      const primary = lowSat({ id: 7 });
      const match = lowSat({ id: 8 });
      const wrongInc = lowSat({ id: 9, inclination: 98 });
      const wrongRaan = lowSat({ id: 10, normalizeRaan: () => 200 });
      const noTle = lowSat({ id: 11, tle1: '' });

      ServiceLocator.getCatalogManager().getSat = vi.fn(() => primary) as never;
      vi.spyOn(p(), 'getFilteredSatellites').mockReturnValue([primary, match, wrongInc, wrongRaan, noTle]);

      const sats = p().findSatsById_(7, 'LEO', 86400, new Date('2026-05-31T00:00:00Z'));

      expect(sats.map((s: { id: number }) => s.id)).toEqual([7, 8]);
    });
  });

  describe('findSatsById_ GEO neighbours', () => {
    const geoSat = (over: Record<string, unknown>) =>
      Object.assign(Object.create(Object.getPrototypeOf(defaultSat)), defaultSat, {
        tle1: '1 ...',
        period: 24 * 60,
        lla: () => ({ lat: 0, lon: 10 }),
        ...over,
      });

    it('keeps near-longitude geosynchronous satellites and drops the rest', () => {
      const primary = geoSat({ id: 7 });
      const near = geoSat({ id: 8, lla: () => ({ lat: 0, lon: 10.5 }) });
      const far = geoSat({ id: 9, lla: () => ({ lat: 0, lon: 120 }) });
      const fast = geoSat({ id: 10, period: 90 });
      const noPos = geoSat({ id: 11, lla: () => null });

      ServiceLocator.getCatalogManager().getSat = vi.fn(() => primary) as never;
      vi.spyOn(p(), 'getFilteredSatellites').mockReturnValue([primary, near, far, fast, noPos]);

      const sats = p().findSatsById_(7, 'GEO', 86400, new Date('2026-05-31T00:00:00Z'));

      expect(sats.map((s: { id: number }) => s.id)).toEqual([7, 8]);
    });
  });
});
