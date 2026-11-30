import { OemSatellite, ParsedOem } from '@app/app/objects/oem-satellite';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Vector3D } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const makeSv = (epochSec: number): J2000 =>
  new J2000(
    EpochUTC.fromDateTime(new Date(epochSec * 1000)),
    new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
    new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond)
  );

const makeBlock = (center: string, frame: string, startSec: number) => ({
  metadata: {
    OBJECT_NAME: 'TEST SAT',
    OBJECT_ID: '2026-001A',
    CENTER_NAME: center,
    REF_FRAME: frame,
    TIME_SYSTEM: 'UTC',
    START_TIME: '2026-01-01T00:00:00',
    STOP_TIME: '2026-01-02T00:00:00',
  },
  ephemeris: [makeSv(startSec), makeSv(startSec + 60)],
});

const makeOem = (blocks = 1): ParsedOem => {
  const startSec = Date.UTC(2026, 0, 1) / 1000;

  return {
    header: {
      START_TIME: new Date(2026, 0, 1),
      STOP_TIME: new Date(2026, 0, 2),
      CCSDS_OEM_VERS: '2.0',
      CREATION_DATE: '2026-01-01T00:00:00',
      ORIGINATOR: 'TEST',
      COMMENT: [],
    },
    dataBlocks: Array.from({ length: blocks }, (_, i) => makeBlock(i === 0 ? 'EARTH' : 'MARS', i === 0 ? 'EME2000' : 'ICRF', startSec + i * 120)),
  };
};

describe('OemSatellite.centerNameAndFrame block selection', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('reads the block selected by dataBlockIdx', () => {
    const sat = new OemSatellite(makeOem(2));

    sat.dataBlockIdx_ = 1;
    expect(sat.centerNameAndFrame).toEqual({ centerName: 'MARS', refFrame: 'ICRF' });
  });

  it('falls back to the first block when the index is out of range', () => {
    const sat = new OemSatellite(makeOem(2));

    sat.dataBlockIdx_ = 7;
    expect(sat.centerNameAndFrame).toEqual({ centerName: 'EARTH', refFrame: 'EME2000' });
  });

  it('returns empty strings when there are no data blocks', () => {
    const sat = new OemSatellite(makeOem());

    sat.OemDataBlocks = [];
    expect(sat.centerNameAndFrame).toEqual({ centerName: '', refFrame: '' });
  });
});

describe('OemSatellite.drawFullOrbitPath', () => {
  const createOrbitPath = vi.fn();
  const line = { isGarbage: false };

  beforeEach(() => {
    setupStandardEnvironment();
    createOrbitPath.mockReset().mockReturnValue(line);
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue({ createOrbitPath } as never);
    settingsManager.isOrbitCruncherInEcf = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isOrbitCruncherInEcf = false;
  });

  it('builds ECI points from every state vector and caches them', () => {
    const sat = new OemSatellite(makeOem(2));

    sat.drawFullOrbitPath();

    expect(createOrbitPath).toHaveBeenCalledTimes(1);
    const points = createOrbitPath.mock.calls[0][0] as number[][];

    expect(points).toHaveLength(4);
    expect(sat.pointsForOrbitPath).toBe(points);
    expect(sat.orbitFullPathLine).toBe(line);
  });

  it('does nothing when the line already exists', () => {
    const sat = new OemSatellite(makeOem());

    sat.orbitFullPathLine = line as never;
    sat.drawFullOrbitPath();
    expect(createOrbitPath).not.toHaveBeenCalled();
  });

  it('reuses cached ECI points without recomputing', () => {
    const sat = new OemSatellite(makeOem());
    const cached: [number, number, number][] = [[1, 2, 3]];

    sat.pointsForOrbitPath = cached;
    sat.drawFullOrbitPath();
    expect(createOrbitPath.mock.calls[0][0]).toBe(cached);
  });

  it('rotates points into ECEF and does not cache them in ECF mode', () => {
    settingsManager.isOrbitCruncherInEcf = true;
    const sat = new OemSatellite(makeOem());

    sat.pointsForOrbitPath = [[9, 9, 9]];
    sat.drawFullOrbitPath();

    const points = createOrbitPath.mock.calls[0][0] as number[][];

    expect(points).toHaveLength(2);
    expect(Math.hypot(points[0][0], points[0][1], points[0][2])).toBeCloseTo(7000, 0);
    expect(sat.pointsForOrbitPath).toEqual([[9, 9, 9]]);
  });
});
