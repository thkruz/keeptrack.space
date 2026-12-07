import { SatMath } from '@app/app/analysis/sat-math';
import { OemSatellite, ParsedOem } from '@app/app/objects/oem-satellite';
import { TearrType } from '@app/app/sensors/sensor-math';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SpaceObjectType } from '@app/engine/ootk/src/main';
import { dateFormat } from '@app/engine/utils/dateFormat';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Vector3D } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySat = any;

const START_SEC = Date.UTC(2026, 0, 1) / 1000;

const makeSv = (epochSec: number): J2000 =>
  new J2000(
    EpochUTC.fromDateTime(new Date(epochSec * 1000)),
    new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
    new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond)
  );

const makeBlock = (center: string, startSec: number, count = 3, comment?: string[]) => ({
  metadata: {
    OBJECT_NAME: 'PHASE SAT',
    OBJECT_ID: '2026-002A',
    CENTER_NAME: center,
    REF_FRAME: 'EME2000',
    TIME_SYSTEM: 'UTC',
    START_TIME: '2026-01-01T00:00:00',
    STOP_TIME: '2026-01-02T00:00:00',
    ...(comment ? { COMMENT: comment } : {}),
  },
  ephemeris: Array.from({ length: count }, (_, i) => makeSv(startSec + i * 60)),
});

const makeOem = (center = 'EARTH', blocks = 1, headerComment: string[] = []): ParsedOem => ({
  header: {
    START_TIME: new Date(2026, 0, 1),
    STOP_TIME: new Date(2026, 0, 2),
    CCSDS_OEM_VERS: '2.0',
    CREATION_DATE: '2026-01-01T00:00:00',
    ORIGINATOR: 'TEST',
    COMMENT: headerComment,
  },
  dataBlocks: Array.from({ length: blocks }, (_, i) => makeBlock(center, START_SEC + i * 1000)),
});

const aer = (el: number) => ({ az: 100, el, rng: 500 }) as never;

describe('OemSatellite construction phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('throws when the OEM has no data blocks', () => {
    const oem = makeOem();

    oem.dataBlocks = [];

    expect(() => new OemSatellite(oem)).toThrow('No data blocks found in OEM file.');
  });

  it('throws when the last data block has no state vectors', () => {
    const oem = makeOem();

    oem.dataBlocks[0].ephemeris = [];

    expect(() => new OemSatellite(oem)).toThrow('No state vectors found in the last data block of the OEM file.');
  });

  it('throws when the last state vector is missing', () => {
    const oem = makeOem();

    oem.dataBlocks[0].ephemeris = [undefined as never];

    expect(() => new OemSatellite(oem)).toThrow('No state vectors found in the last data block of the OEM file.');
  });

  it('maps CENTER_NAME to the center body', () => {
    expect(new OemSatellite(makeOem('MARS BARYCENTER')).centerBody).toBe(SolarBody.Mars);
    expect(new OemSatellite(makeOem('SUN')).centerBody).toBe(SolarBody.Sun);
    expect(new OemSatellite(makeOem('SOLAR SYSTEM BARYCENTER')).centerBody).toBe(SolarBody.Sun);
    expect(new OemSatellite(makeOem('EARTH')).centerBody).toBe(SolarBody.Earth);
    expect(new OemSatellite(makeOem('SOMEWHERE ELSE')).centerBody).toBe(SolarBody.Earth);
  });

  it('copies the object name, source and header', () => {
    const oem = makeOem();
    const sat = new OemSatellite(oem);

    expect(sat.name).toBe('PHASE SAT');
    expect(sat.source).toBe('OEM File');
    expect(sat.header).toBe(oem.header);
    expect(sat.intlDes).toBe('2026-002A');
    expect(sat.type).toBe(SpaceObjectType.NOTIONAL);
  });

  it('takes the NORAD id from a header comment and becomes a payload', () => {
    const sat = new OemSatellite(makeOem('EARTH', 1, ['NORAD_ID = 25544']));

    expect(sat.sccNum).toBe('25544');
    expect(sat.sccNum6).toBe('025544');
    expect(sat.type).toBe(SpaceObjectType.PAYLOAD);
  });

  it('skips an invalid NORAD id and uses the first valid one from a data block comment', () => {
    const oem = makeOem('EARTH', 1, ['NORAD_ID = not-a-number!']);

    oem.dataBlocks[0] = makeBlock('EARTH', START_SEC, 3, ['unrelated', 'NORAD_ID = 00005']);
    const sat = new OemSatellite(oem);

    expect(sat.sccNum).toBe('5');
    expect(sat.type).toBe(SpaceObjectType.PAYLOAD);
  });

  it('stays notional when no comment carries a NORAD id', () => {
    const sat = new OemSatellite(makeOem('EARTH', 1, ['just a comment']));

    expect(sat.type).toBe(SpaceObjectType.NOTIONAL);
  });
});

describe('OemSatellite tear data phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const now = new Date(Date.UTC(2026, 0, 1, 0, 1, 0));
  const sensor = { objName: 'SENSOR' } as never;

  describe('getRiseSetType_', () => {
    const type = (current: number, next: number | null, isRise: boolean, isInFOVNext: boolean, isMaxElFound: boolean) =>
      (OemSatellite as AnySat).getRiseSetType_(aer(current), next === null ? null : aer(next), isRise, isInFOVNext, isMaxElFound);

    it('reports max elevation when the next sample is lower', () => {
      expect(type(50, 40, false, true, false)).toBe(TearrType.MAX_EL);
      expect(type(50, 40, true, true, false)).toBe(TearrType.RISE_AND_MAX_EL);
    });

    it('reports a rise when max elevation was already found or the next sample is higher', () => {
      expect(type(50, 40, true, true, true)).toBe(TearrType.RISE);
      expect(type(50, 60, true, true, false)).toBe(TearrType.RISE);
    });

    it('reports a set when the next sample is out of view', () => {
      expect(type(50, 60, false, false, false)).toBe(TearrType.MAX_EL_AND_SET);
      expect(type(50, null, false, false, true)).toBe(TearrType.SET);
    });

    it('reports nothing for a plain in-view sample', () => {
      expect(type(50, 60, false, true, false)).toBeNull();
    });
  });

  describe('getRiseSetTearData_', () => {
    const run = (previousInView: boolean, nextInView: boolean, nextEl: number, isMaxElFound = false) => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const times: number[] = [];

      vi.spyOn(sat, 'getRae').mockImplementation(((time: Date) => {
        times.push(time.getTime());

        return times.length === 1 ? aer(10) : aer(nextEl);
      }) as never);
      const inView = [previousInView, nextInView];

      vi.spyOn(SatMath, 'checkIsInView').mockImplementation((() => inView.shift() ?? true) as never);

      return { result: sat.getRiseSetTearData_(now, sensor, aer(30), true, isMaxElFound), times };
    };

    it('probes one second before and after the moment', () => {
      const { times } = run(true, true, 20);

      expect(times).toEqual([now.getTime() - 1000, now.getTime() + 1000]);
    });

    it('returns a rise row when the satellite was out of view a second earlier', () => {
      const { result } = run(false, true, 40);

      expect(result).toEqual({
        time: dateFormat(now, 'isoDateTime', true),
        rng: 500,
        az: 100,
        el: 30,
        type: TearrType.RISE,
        inView: true,
        objName: 'SENSOR',
      });
    });

    it('returns a max elevation row when the next sample is lower', () => {
      expect(run(true, true, 20).result.type).toBe(TearrType.MAX_EL);
    });

    it('returns a set row when the satellite leaves view after max elevation', () => {
      expect(run(true, false, 40, true).result.type).toBe(TearrType.SET);
    });

    it('returns an empty row for an ordinary in-view moment', () => {
      expect(run(true, true, 40).result).toEqual({ time: '', rng: null, az: null, el: null, inView: true, objName: 'SENSOR' });
    });
  });

  describe('getTearData', () => {
    it('returns an empty row without a range-azimuth-elevation fix', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      vi.spyOn(sat, 'getRae').mockReturnValue(null);

      expect(sat.getTearData(now, [sensor])).toEqual({ time: '', rng: null, az: null, el: null });
    });

    it('returns the plain visible row', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      vi.spyOn(sat, 'getRae').mockReturnValue(aer(30));
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);

      expect(sat.getTearData(now, [sensor])).toEqual({
        time: dateFormat(now, 'isoDateTime', true),
        rng: 500,
        az: 100,
        el: 30,
        inView: true,
        objName: 'SENSOR',
      });
    });

    it('returns the position without a time when out of view', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      vi.spyOn(sat, 'getRae').mockReturnValue(aer(30));
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(false);

      expect(sat.getTearData(now, [sensor])).toEqual({ time: '', rng: 500, az: 100, el: 30, inView: false, objName: 'SENSOR' });
    });

    it('delegates to the rise/set row when only rise and set times are wanted', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const row = { time: 'x', rng: 1, az: 2, el: 3 };

      vi.spyOn(sat, 'getRae').mockReturnValue(aer(30));
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
      const spy = vi.spyOn(sat, 'getRiseSetTearData_').mockReturnValue(row);

      expect(sat.getTearData(now, [sensor], true, true)).toBe(row);
      expect(spy).toHaveBeenCalledWith(now, sensor, aer(30), true, true);
    });
  });
});

describe('OemSatellite orbit path phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isOrbitCruncherInEcf = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isOrbitCruncherInEcf = false;
  });

  describe('regenerateOrbitVisualizations_', () => {
    const setup = (hasFullPath: boolean, isDrawHistory: boolean) => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.orbitFullPathLine = hasFullPath ? {} : null;
      sat.isDrawOrbitHistory = isDrawHistory;
      sat.pointsForOrbitPath = [[1, 2, 3]];
      sat.removeFullOrbitPath = vi.fn();
      sat.removeOrbitHistory = vi.fn();
      sat.drawFullOrbitPath = vi.fn();
      sat.drawOrbitHistory = vi.fn();
      sat.regenerateOrbitVisualizations_();

      return sat;
    };

    it('clears both lines and redraws them when they existed', () => {
      const sat = setup(true, true);

      expect(sat.removeFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(sat.removeOrbitHistory).toHaveBeenCalledTimes(1);
      expect(sat.pointsForOrbitPath).toBeNull();
      expect(sat.drawFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(sat.drawOrbitHistory).toHaveBeenCalledTimes(1);
    });

    it('does not redraw lines that were not shown', () => {
      const sat = setup(false, false);

      expect(sat.removeFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(sat.drawFullOrbitPath).not.toHaveBeenCalled();
      expect(sat.drawOrbitHistory).not.toHaveBeenCalled();
    });
  });

  describe('refreshOrbitHistory_', () => {
    it('redraws and records the indices when the state vector changed', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.stateVectorIdx_ = 2;
      sat.dataBlockIdx_ = 0;
      sat.drawOrbitHistory = vi.fn();
      sat.updateHistoryEndpoint_ = vi.fn();
      sat.refreshOrbitHistory_();

      expect(sat.drawOrbitHistory).toHaveBeenCalledTimes(1);
      expect(sat.updateHistoryEndpoint_).not.toHaveBeenCalled();
      expect(sat.lastHistoryStateVectorIdx_).toBe(2);
      expect(sat.lastHistoryDataBlockIdx_).toBe(0);
    });

    it('only moves the endpoint when the state vector is unchanged', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.lastHistoryStateVectorIdx_ = sat.stateVectorIdx_;
      sat.lastHistoryDataBlockIdx_ = sat.dataBlockIdx_;
      sat.drawOrbitHistory = vi.fn();
      sat.updateHistoryEndpoint_ = vi.fn();
      sat.refreshOrbitHistory_();

      expect(sat.drawOrbitHistory).not.toHaveBeenCalled();
      expect(sat.updateHistoryEndpoint_).toHaveBeenCalledTimes(1);
    });
  });

  describe('getOffsetOrigin_', () => {
    const moonTeme = { position: { x: 1, y: 2, z: 3 } };

    beforeEach(() => {
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({
        moons: { Moon: { getTeme: vi.fn(() => moonTeme) } },
        planets: { Mars: { position: [10, 20, 30] } },
      } as never);
    });

    it('returns the Moon position when a Moon offset is requested', () => {
      expect((new OemSatellite(makeOem()) as AnySat).getOffsetOrigin_(true)).toBe(moonTeme);
    });

    it('returns the Mars position for a Mars-centered ephemeris', () => {
      expect((new OemSatellite(makeOem('MARS BARYCENTER')) as AnySat).getOffsetOrigin_(false)).toEqual({ position: { x: 10, y: 20, z: 30 } });
    });

    it('returns a zero origin otherwise', () => {
      expect((new OemSatellite(makeOem()) as AnySat).getOffsetOrigin_(false)).toEqual({ position: { x: 0, y: 0, z: 0 } });
    });
  });

  describe('getCurrentPositionAnchor_', () => {
    const origin = { position: { x: 1, y: 2, z: 3 } };

    it('returns the position unchanged around Earth', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const wasCenter = settingsManager.centerBody;

      settingsManager.centerBody = SolarBody.Earth;
      sat.position = { x: 10, y: 20, z: 30 };
      const anchor = sat.getCurrentPositionAnchor_(origin, false);

      settingsManager.centerBody = wasCenter;

      expect(anchor).toEqual([10, 20, 30]);
    });

    it('subtracts the offset origin off Earth', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const wasCenter = settingsManager.centerBody;

      settingsManager.centerBody = SolarBody.Mars;
      sat.position = { x: 10, y: 20, z: 30 };
      const anchor = sat.getCurrentPositionAnchor_(origin, false);

      settingsManager.centerBody = wasCenter;

      expect(anchor).toEqual([9, 18, 27]);
    });

    it('rotates into ECEF in ECF mode, keeping the vector length', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const wasCenter = settingsManager.centerBody;

      settingsManager.centerBody = SolarBody.Earth;
      sat.position = { x: 7000, y: 0, z: 100 };
      const anchor = sat.getCurrentPositionAnchor_(origin, true);

      settingsManager.centerBody = wasCenter;

      expect(Math.hypot(anchor[0], anchor[1])).toBeCloseTo(7000, 3);
      expect(anchor[2]).toBeCloseTo(100, 6);
    });
  });

  describe('getOffsetPathPoint_', () => {
    const origin = { position: { x: 1, y: 1, z: 1 } };

    const withCache = () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.orbitFullPathCache_ = new Float32Array([100, 200, 300, 1, 110, 210, 310, 1]);
      sat.epochCache_ = new Float64Array([START_SEC * 1000, START_SEC * 1000 + 60000]);

      return sat;
    };

    it('returns the raw cached point when no Moon frame or ECF mode applies', () => {
      expect(withCache().getOffsetPathPoint_(1, origin, false)).toEqual({ x: 110, y: 210, z: 310 });
    });

    it('subtracts the moving Moon offset relative to the origin and caches the Moon position', () => {
      const sat = withCache();
      const getTeme = vi.fn(() => ({ position: { x: 5, y: 6, z: 7 } }));

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ moons: { Moon: { getTeme } } } as never);
      sat.isInertialMoonFrame = true;

      expect(sat.getOffsetPathPoint_(0, origin, false)).toEqual({ x: 96, y: 195, z: 294 });
      sat.getOffsetPathPoint_(0, origin, false);
      expect(getTeme).toHaveBeenCalledTimes(1);
    });

    it('rotates into ECEF in ECF mode, keeping the horizontal length', () => {
      const point = withCache().getOffsetPathPoint_(0, origin, true);

      expect(Math.hypot(point.x, point.y)).toBeCloseTo(Math.hypot(100, 200), 3);
      expect(point.z).toBeCloseTo(300, 6);
    });
  });

  describe('history line', () => {
    it('fillHistoryBuffer_ copies cached points with a trailing 1 and returns the next offset', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.historyBuffer_ = new Float32Array(12);
      const next = sat.fillHistoryBuffer_(new Float32Array([1, 2, 3, 9, 4, 5, 6, 9]), 2, false);

      expect(next).toBe(8);
      expect(Array.from(sat.historyBuffer_.subarray(0, 8))).toEqual([1, 2, 3, 1, 4, 5, 6, 1]);
    });

    it('fillHistoryBuffer_ rotates points into ECEF in ECF mode', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;

      sat.historyBuffer_ = new Float32Array(8);
      sat.epochCache_ = new Float64Array([START_SEC * 1000, START_SEC * 1000 + 1000]);
      sat.fillHistoryBuffer_(new Float32Array([3000, 4000, 100, 1]), 1, true);

      expect(Math.hypot(sat.historyBuffer_[0], sat.historyBuffer_[1])).toBeCloseTo(5000, 1);
      expect(sat.historyBuffer_[2]).toBeCloseTo(100, 3);
      expect(sat.historyBuffer_[3]).toBe(1);
    });

    it('updateOrCreateHistoryLine_ updates the existing line with the written part of the buffer', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const updateData = vi.fn();

      sat.historyBuffer_ = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1, 0, 0, 0, 0]);
      sat.orbitHistoryLine = { updateData };
      sat.updateOrCreateHistoryLine_(2, 8);

      expect(updateData).toHaveBeenCalledTimes(1);
      expect(Array.from(updateData.mock.calls[0][0] as Float32Array)).toEqual([1, 2, 3, 1, 4, 5, 6, 1]);
      expect(updateData.mock.calls[0][1]).toBe(2);
    });

    it('updateOrCreateHistoryLine_ creates the line from the buffer points on first use', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const line = {};
      const createOrbitPath = vi.fn(() => line);

      vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue({ createOrbitPath } as never);
      sat.historyBuffer_ = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1]);
      sat.orbitHistoryLine = null;
      sat.updateOrCreateHistoryLine_(2, 8);

      expect(createOrbitPath.mock.calls[0][0]).toEqual([
        [1, 2, 3],
        [4, 5, 6],
      ]);
      expect(createOrbitPath.mock.calls[0][2]).toBe(SolarBody.Earth);
      expect(sat.orbitHistoryLine).toBe(line);
    });

    it('drawOrbitHistory fills the buffer, appends the current position and updates the line', () => {
      const sat = new OemSatellite(makeOem()) as AnySat;
      const updateData = vi.fn();

      sat.orbitFullPathCache_ = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1, 7, 8, 9, 1]);
      sat.epochCache_ = new Float64Array([0, 1, 2]);
      sat.computeGlobalIndex_ = () => 1;
      sat.position = { x: 70, y: 80, z: 90 };
      sat.orbitHistoryLine = { updateData };
      sat.drawOrbitHistory();

      expect(Array.from(updateData.mock.calls[0][0] as Float32Array)).toEqual([1, 2, 3, 1, 4, 5, 6, 1, 70, 80, 90, 1]);
      expect(updateData.mock.calls[0][1]).toBe(3);
      expect(sat.historyPointCount_).toBe(3);
    });
  });
});

describe('OemSatellite state vector search phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const twoBlocks = () => {
    const oem = makeOem('EARTH', 2);
    const sat = new OemSatellite(oem) as AnySat;

    sat.getOrbitPath = vi.fn();

    return { sat, block0: oem.dataBlocks[0].ephemeris, block1: oem.dataBlocks[1].ephemeris };
  };

  it('isInCachedVectorRange_ is true inside the cached interval and false outside or out of range', () => {
    const { sat, block0 } = twoBlocks();
    const t0 = block0[0].epoch.posix;

    expect(sat.isInCachedVectorRange_(t0 + 10, 0, 0)).toBe(true);
    expect(sat.isInCachedVectorRange_(t0 + 70, 0, 0)).toBe(false);
    expect(sat.isInCachedVectorRange_(t0 + 10, 5, 0)).toBe(false);
    expect(sat.isInCachedVectorRange_(t0 + 10, 0, 9)).toBe(false);
  });

  it('binarySearchInterval_ finds the interval or reports -1', () => {
    const { block0 } = twoBlocks();
    const t0 = block0[0].epoch.posix;
    const find = (time: number, start = 0) => (OemSatellite as AnySat).binarySearchInterval_(block0, time, start);

    expect(find(t0 + 10)).toBe(0);
    expect(find(t0 + 70)).toBe(1);
    expect(find(t0 + 70, 1)).toBe(1);
    expect(find(t0 + 500)).toBe(2);
    expect(find(t0 - 10)).toBe(-1);
  });

  it('findStateVectorTime_ keeps the indices while time stays in the cached interval', () => {
    const { sat, block0 } = twoBlocks();

    sat.findStateVectorTime_(block0[0].epoch.posix + 10);

    expect(sat.dataBlockIdx_).toBe(0);
    expect(sat.stateVectorIdx_).toBe(0);
  });

  it('findStateVectorTime_ moves forward within a block and into the next block', () => {
    const { sat, block0, block1 } = twoBlocks();

    sat.findStateVectorTime_(block0[0].epoch.posix + 70);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([0, 1]);

    sat.findStateVectorTime_(block1[0].epoch.posix + 70);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([1, 1]);
  });

  it('findStateVectorTime_ searches backward from the cached block', () => {
    const { sat, block0, block1 } = twoBlocks();

    sat.findStateVectorTime_(block1[0].epoch.posix + 70);
    sat.findStateVectorTime_(block0[0].epoch.posix + 10);

    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([0, 0]);
  });

  it('findStateVectorTime_ pins to the last vector of the last block after the end', () => {
    const { sat, block1 } = twoBlocks();

    sat.findStateVectorTime_(block1[2].epoch.posix + 5000);

    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([1, 2]);
  });

  it('findStateVectorTime_ leaves the indices alone before the first block', () => {
    const { sat, block0 } = twoBlocks();

    sat.findStateVectorTime_(block0[0].epoch.posix - 5000);

    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([0, 0]);
  });

  it('searchBlockForStateVector_ skips a block that ended before simTime unless it is the last', () => {
    const { sat, block0 } = twoBlocks();
    const after0 = block0[2].epoch.posix + 10;

    expect(sat.searchBlockForStateVector_(0, after0, 0, 0)).toBe(false);
    expect(sat.searchBlockForStateVector_(1, after0 + 5000, 0, 0)).toBe(true);
  });
});

describe('OemSatellite ECF mode sync and block skipping', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    settingsManager.isOrbitCruncherInEcf = false;
  });

  it('syncEcfMode_ regenerates once when the setting changes, then stays quiet', () => {
    const sat = new OemSatellite(makeOem()) as AnySat;

    sat.regenerateOrbitVisualizations_ = vi.fn();
    sat.lastEcfMode_ = false;
    settingsManager.isOrbitCruncherInEcf = true;
    sat.syncEcfMode_();
    sat.syncEcfMode_();

    expect(sat.lastEcfMode_).toBe(true);
    expect(sat.regenerateOrbitVisualizations_).toHaveBeenCalledTimes(1);
  });

  it('isBlockSkipped_ is true before the block start and after a non-last block end only', () => {
    const sat = new OemSatellite(makeOem('EARTH', 2)) as AnySat;
    const first = sat.OemDataBlocks[0].ephemeris;
    const second = sat.OemDataBlocks[1].ephemeris;

    expect(sat.isBlockSkipped_(0, first[0].epoch.posix - 1)).toBe(true);
    expect(sat.isBlockSkipped_(0, first[2].epoch.posix + 1)).toBe(true);
    expect(sat.isBlockSkipped_(0, first[0].epoch.posix + 1)).toBe(false);
    expect(sat.isBlockSkipped_(1, second[2].epoch.posix + 1)).toBe(false);
  });
});

describe('OemSatellite.searchStartIndex_', () => {
  const vectors = [makeSv(START_SEC), makeSv(START_SEC + 60), makeSv(START_SEC + 120)];
  const start = (time: number, cached: boolean, startVector: number) => (OemSatellite as AnySat).searchStartIndex_(vectors, time, cached, startVector);

  it('starts at the cached vector for forward time in the cached block', () => {
    expect(start(vectors[1].epoch.posix + 5, true, 1)).toBe(1);
  });

  it('starts at 0 for another block, backward time or a missing cached vector', () => {
    expect(start(vectors[1].epoch.posix + 5, false, 1)).toBe(0);
    expect(start(vectors[0].epoch.posix, true, 1)).toBe(0);
    expect(start(vectors[1].epoch.posix, true, 9)).toBe(0);
  });
});

describe('OemSatellite.searchBlockForStateVector_ outcomes', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const build = () => new OemSatellite(makeOem('EARTH', 2)) as AnySat;

  it('sets the indices and returns true when an interval holds simTime', () => {
    const sat = build();
    const t = sat.OemDataBlocks[0].ephemeris[1].epoch.posix + 5;

    expect(sat.searchBlockForStateVector_(0, t, 0, 0)).toBe(true);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([0, 1]);
  });

  it('pins to the final vector of the last block after its end', () => {
    const sat = build();
    const last = sat.OemDataBlocks[1].ephemeris;

    expect(sat.searchBlockForStateVector_(1, last[2].epoch.posix + 9999, 0, 0)).toBe(true);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([1, 2]);
  });

  it('pinToLastVector_ pins only in the last block at or after the final epoch', () => {
    const sat = build();
    const first = sat.OemDataBlocks[0].ephemeris;
    const last = sat.OemDataBlocks[1].ephemeris;

    expect(sat.pinToLastVector_(0, first[2].epoch.posix + 1, first)).toBe(false);
    expect(sat.pinToLastVector_(1, last[2].epoch.posix - 1, last)).toBe(false);
    expect(sat.pinToLastVector_(1, last[2].epoch.posix, last)).toBe(true);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([1, 2]);
  });

  it('returns false and leaves the indices when simTime is before the block', () => {
    const sat = build();
    const before = sat.OemDataBlocks[1].ephemeris[0].epoch.posix - 5;

    sat.dataBlockIdx_ = 0;
    sat.stateVectorIdx_ = 0;

    expect(sat.searchBlockForStateVector_(1, before, 0, 0)).toBe(false);
    expect([sat.dataBlockIdx_, sat.stateVectorIdx_]).toEqual([0, 0]);
  });
});
