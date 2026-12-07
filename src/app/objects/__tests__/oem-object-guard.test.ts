import { OemSatellite, ParsedOem } from '@app/app/objects/oem-satellite';
import { isOemObject, OEM_OBJECT_BRAND } from '@app/engine/objects/oem-object';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Satellite, Seconds, Vector3D } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const makeStateVector = (epochSec: number): J2000 =>
  new J2000(
    EpochUTC.fromDateTime(new Date(epochSec * 1000)),
    new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
    new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond)
  );

const makeOem = (): ParsedOem => {
  const startSec = (Date.UTC(2026, 0, 1) / 1000) as Seconds;

  return {
    header: {
      START_TIME: new Date(2026, 0, 1),
      STOP_TIME: new Date(2026, 0, 2),
      CCSDS_OEM_VERS: '2.0',
      CREATION_DATE: '2026-01-01T00:00:00',
      ORIGINATOR: 'TEST',
      COMMENT: [],
    },
    dataBlocks: [
      {
        metadata: {
          OBJECT_NAME: 'TEST SAT',
          OBJECT_ID: '2026-001A',
          CENTER_NAME: 'EARTH',
          REF_FRAME: 'EME2000',
          TIME_SYSTEM: 'UTC',
          START_TIME: '2026-01-01T00:00:00',
          STOP_TIME: '2026-01-02T00:00:00',
        },
        ephemeris: [makeStateVector(startSec), makeStateVector(startSec + 60)],
      },
    ],
  } as unknown as ParsedOem;
};

describe('isOemObject', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  class ProLikeOem extends OemSatellite {}

  it('matches every case that instanceof OemSatellite matches', () => {
    const base = new OemSatellite(makeOem());
    const sub = new ProLikeOem(makeOem());
    const cloned = base.clone();
    const proto = Object.create(OemSatellite.prototype) as object;

    for (const obj of [base, sub, cloned, proto]) {
      expect(obj instanceof OemSatellite).toBe(true);
      expect(isOemObject(obj)).toBe(true);
    }
  });

  it('rejects everything instanceof rejects', () => {
    const notOem: unknown[] = [
      null,
      undefined,
      0,
      'oem',
      {},
      [],
      { source: 'x', dotColor: [0, 0, 0, 1] },
      Object.create(null),
      new Satellite({
        id: 1,
        name: 'x',
        tle1: '1 25544U 98067A   26001.00000000  .00000000  00000-0  00000-0 0  9990',
        tle2: '2 25544  51.6400 000.0000 0000000   0.0000   0.0000 15.50000000000000',
      } as never),
    ];

    for (const obj of notOem) {
      expect(obj instanceof OemSatellite).toBe(false);
      expect(isOemObject(obj)).toBe(false);
    }
  });

  it('does not match when the brand is absent or not exactly true', () => {
    expect(isOemObject({ [OEM_OBJECT_BRAND]: false })).toBe(false);
    expect(isOemObject({ [OEM_OBJECT_BRAND]: 1 })).toBe(false);
  });

  it('brand key is shared across realms through Symbol.for', () => {
    expect(OEM_OBJECT_BRAND).toBe(Symbol.for('keeptrack.oem-object'));
  });
});
