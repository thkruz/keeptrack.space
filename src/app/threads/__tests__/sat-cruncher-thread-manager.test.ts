import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PosCruncherMsgType } from '@app/engine/threads/position-cruncher-messages';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { lastMsg, makeThreadManager } from '@test/environment/worker-stub';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SatCruncherThreadManager } from '../sat-cruncher-thread-manager';

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

const makeMgr = () => makeThreadManager(() => new SatCruncherThreadManager([]));

describe('SatCruncherThreadManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('lifecycle', () => {
    it('uses the provided worker stub', () => {
      const { mgr, worker } = makeMgr();

      expect(mgr.worker).toBe(worker);
    });

    it('terminates and clears the worker', () => {
      const { mgr, worker } = makeMgr();

      mgr.terminate();

      expect(worker.terminate).toHaveBeenCalled();
      expect(mgr.worker).toBeNull();
    });

    it('send helpers are silent no-ops before a worker exists', () => {
      const mgr = new SatCruncherThreadManager([]);

      expect(() => {
        mgr.sendSunlightViewToggle(true);
        mgr.sendSatelliteSelected([1]);
      }).not.toThrow();
    });
  });

  describe('send helpers', () => {
    it('only sends matching preparation batches before the first catalog', () => {
      const { mgr, worker } = makeMgr();

      mgr.prepareTles([TLE1], []);
      mgr.prepareTles([], []);
      mgr.prepareTles([TLE1], [TLE2]);
      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.PREPARE_TLES, tle1s: [TLE1], tle2s: [TLE2] });
      mgr.sendCatalogData('initial', 0);
      mgr.prepareTles([TLE1], [TLE2]);
      expect(worker.postMessage).toHaveBeenCalledTimes(2);
      expect(lastMsg(worker)).toMatchObject({ typ: PosCruncherMsgType.OBJ_DATA, seqNum: 1 });
    });

    it('sendCatalogData posts OBJ_DATA and increments the sequence number', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendCatalogData('catalog-text', 50, true);

      expect(lastMsg(worker)).toEqual({
        typ: PosCruncherMsgType.OBJ_DATA,
        dat: 'catalog-text',
        fieldOfViewSetLength: 50,
        isLowPerf: true,
        seqNum: 1,
      });

      mgr.sendCatalogData('again', 60);
      expect(lastMsg(worker).seqNum).toBe(2);
    });

    it('sendTimeSync posts OFFSET with the time fields', () => {
      const { mgr, worker } = makeMgr();

      // eslint-disable-next-line no-sync -- domain method name, not a Node fs sync call
      mgr.sendTimeSync(1000, 42, 2);

      expect(lastMsg(worker)).toEqual({
        typ: PosCruncherMsgType.OFFSET,
        staticOffset: 1000,
        dynamicOffsetEpoch: 42,
        propRate: 2,
      });
    });

    it('sendPause posts PAUSE with the flag', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendPause(true);
      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.PAUSE, isPaused: true });

      mgr.sendPause(false);
      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.PAUSE, isPaused: false });
    });

    it('sendSatEdit posts SAT_EDIT with the satellite fields', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendSatEdit(7, 'TLE-1', 'TLE-2', true);

      expect(lastMsg(worker)).toEqual({
        typ: PosCruncherMsgType.SAT_EDIT,
        id: 7,
        tle1: 'TLE-1',
        tle2: 'TLE-2',
        active: true,
        seqNum: 0,
      });
    });

    it('sendSatEditBatch posts one SAT_EDIT_BATCH with parallel arrays', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendSatEditBatch([7, 8], ['a1', 'b1'], ['a2', 'b2'], [true, false]);

      expect(lastMsg(worker)).toEqual({
        typ: PosCruncherMsgType.SAT_EDIT_BATCH,
        ids: [7, 8],
        tle1s: ['a1', 'b1'],
        tle2s: ['a2', 'b2'],
        actives: [true, false],
        seqNum: 0,
      });
    });

    it('sendNewMissile spreads the missile payload under NEW_MISSILE', () => {
      const { mgr, worker } = makeMgr();
      const data = {
        id: 5,
        active: true,
        latList: [1, 2],
        lonList: [3, 4],
        altList: [5, 6],
        startTime: 123,
      } as never;

      mgr.sendNewMissile(data);

      expect(lastMsg(worker)).toMatchObject({ typ: PosCruncherMsgType.NEW_MISSILE, id: 5, startTime: 123 });
    });

    it('sendSensorUpdate posts SENSOR with the sensor array', () => {
      const { mgr, worker } = makeMgr();
      const sensors = [{ objName: 'RADAR-1' }] as never;

      mgr.sendSensorUpdate(sensors);

      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.SENSOR, sensor: sensors });
    });

    it('sendSunlightViewToggle posts SUNLIGHT_VIEW with the flag', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendSunlightViewToggle(true);

      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.SUNLIGHT_VIEW, isSunlightView: true });
    });

    it('sendMarkerUpdate posts UPDATE_MARKERS', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendMarkerUpdate(10);

      expect(lastMsg(worker)).toMatchObject({ typ: PosCruncherMsgType.UPDATE_MARKERS, fieldOfViewSetLength: 10 });
    });

    it('sendSatelliteSelected posts SATELLITE_SELECTED with the ids', () => {
      const { mgr, worker } = makeMgr();

      mgr.sendSatelliteSelected([1, 2, 3]);

      expect(lastMsg(worker)).toEqual({ typ: PosCruncherMsgType.SATELLITE_SELECTED, satelliteSelected: [1, 2, 3] });
    });
  });

  describe('onMessage guards', () => {
    it('returns early when there is no message data', () => {
      const { mgr } = makeMgr();

      expect(() => (mgr as unknown as { onMessage: (e: { data: unknown }) => void }).onMessage({ data: null })).not.toThrow();
    });

    it('discards stale messages from an older catalog sequence', () => {
      const { mgr } = makeMgr();

      mgr.sendCatalogData('x', 1); // currentSeqNum_ = 1

      // A message with a lower seqNum must be ignored without touching DotsManager.
      expect(() => (mgr as unknown as { onMessage: (e: { data: unknown }) => void }).onMessage({ data: { seqNum: 0 } })).not.toThrow();
    });

    describe('catalog swap races (main thread)', () => {
      type Handler = { onMessage: (e: { data: unknown }) => void };

      const setup = () => {
        const { mgr, worker } = makeMgr();
        const updateCruncherBuffers = vi.fn();
        const objectCache: unknown[] = [];

        vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ updateCruncherBuffers, positionData: null, velocityData: null } as never);
        vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache, sensorMarkerArray: [], numObjects: 0 } as never);

        return { mgr, worker, updateCruncherBuffers, objectCache, deliver: (data: unknown) => (mgr as unknown as Handler).onMessage({ data }) };
      };

      it('drops position output from the old catalog that arrives after a swap, accepts the new one', () => {
        const { mgr, updateCruncherBuffers, deliver } = setup();

        mgr.sendCatalogData('old', 1); // seq 1
        mgr.sendCatalogData('new', 1); // seq 2 (swap)

        deliver({ satPos: new Float32Array(3), gmst: 0, seqNum: 1 }); // in flight from the old loop
        expect(updateCruncherBuffers).not.toHaveBeenCalled();

        deliver({ satPos: new Float32Array(3), gmst: 0, seqNum: 2 });
        expect(updateCruncherBuffers).toHaveBeenCalledTimes(1);
      });

      it('applies only current deactivations without treating them as frames', () => {
        vi.useFakeTimers();
        try {
          const { mgr, objectCache, deliver, updateCruncherBuffers } = setup();
          const sats = [0, 1, 2].map((id) => new Satellite({ id, tle1: TLE1 as TleLine1, tle2: TLE2 as TleLine2 }));

          objectCache.push(...sats);
          mgr.sendCatalogData('initial', 0);
          deliver({ badObjectIds: [0, 1], seqNum: 0 });
          expect(sats.every((sat) => sat.active)).toBe(true);
          deliver({ badObjectIds: [1, 99, 2], seqNum: 1 });
          expect(sats.map((sat) => sat.active)).toEqual([true, false, false]);
          deliver({ badObjectId: 0, seqNum: 1 });
          expect(sats[0].active).toBe(false);
          expect(updateCruncherBuffers).not.toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });

      it('drops a stale badObjectId so an old index cannot deactivate a satellite in the new catalog', () => {
        const { mgr, objectCache, deliver } = setup();
        const sat = new Satellite({ id: 3, tle1: TLE1 as TleLine1, tle2: TLE2 as TleLine2 });

        objectCache[3] = sat;
        mgr.sendCatalogData('old', 1);
        mgr.sendCatalogData('new', 1);

        deliver({ badObjectId: 3, seqNum: 1 });
        expect(sat.active).toBe(true);

        // Control: the same message at the current sequence does deactivate it.
        deliver({ badObjectId: 3, seqNum: 2 });
        expect(sat.active).toBe(false);
      });

      it('emits satellitesDeactivated once, after a burst of bad-TLE messages settles', () => {
        vi.useFakeTimers();
        try {
          const { mgr, objectCache, deliver } = setup();
          const emit = vi.spyOn(EventBus.getInstance(), 'emit');

          for (const id of [3, 4, 5]) {
            objectCache[id] = new Satellite({ id, tle1: TLE1 as TleLine1, tle2: TLE2 as TleLine2 });
          }
          mgr.sendCatalogData('c', 1);

          deliver({ badObjectId: 3, seqNum: 1 });
          vi.advanceTimersByTime(100);
          deliver({ badObjectId: 4, seqNum: 1 });
          vi.advanceTimersByTime(100);
          deliver({ badObjectId: 5, seqNum: 1 });
          expect(emit).not.toHaveBeenCalledWith(EventBusEvent.satellitesDeactivated);

          vi.advanceTimersByTime(300);
          expect(emit.mock.calls.filter(([event]) => event === EventBusEvent.satellitesDeactivated)).toHaveLength(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('tags edits and missiles with the current catalog sequence number', () => {
        const { mgr, worker } = makeMgr();

        mgr.sendCatalogData('c', 1);
        mgr.sendCatalogData('c', 1);

        mgr.sendSatEdit(1, 'a', 'b');
        expect(lastMsg(worker).seqNum).toBe(2);
        mgr.sendSatEditBatch([1], ['a'], ['b']);
        expect(lastMsg(worker).seqNum).toBe(2);
        mgr.sendNewMissile({ id: 1, active: true, latList: [], lonList: [], altList: [], startTime: 0 });
        expect(lastMsg(worker).seqNum).toBe(2);
      });
    });
  });
});
