import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { Missile } from '@app/plugins/missile/missile-math';
import { SpaceObjectType } from '@ootk/src/main';

// fillMissileObject_ is a private static - reach it through a cast.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = Missile as any;

const blank = () =>
  new MissileObject({ id: 0, desc: 'old desc', active: false, latList: [], lonList: [], altList: [], timeList: [], startTime: 0, maxAlt: 0, country: 'old', launchVehicle: '' });

const params = (over: Record<string, unknown> = {}) => ({
  AltitudeList: [0, 5, 0],
  LatList: [1, 2, 3],
  LongList: [4, 5, 6],
  MissileObjectNum: 7,
  MaxAltitude: 5,
  CurrentTime: 1234,
  country: '',
  MissileDesc: '',
  ...over,
});

describe('Missile.fillMissileObject_', () => {
  it('copies the trajectory, marks the object active and names it after its id', () => {
    const obj = blank();

    M.fillMissileObject_(obj, params());

    expect(obj.altList).toEqual([0, 5, 0]);
    expect(obj.latList).toEqual([1, 2, 3]);
    expect(obj.lonList).toEqual([4, 5, 6]);
    expect(obj.active).toBe(true);
    expect(obj.type).toBe(SpaceObjectType.UNKNOWN);
    expect(obj.id).toBe(7);
    expect(obj.name).toBe('RV_7');
    expect(obj.maxAlt).toBe(5);
    expect(obj.startTime).toBe(1234);
  });

  it('parses a string slot number', () => {
    const obj = blank();

    M.fillMissileObject_(obj, params({ MissileObjectNum: '12' }));

    expect(obj.id).toBe(12);
    expect(obj.name).toBe('RV_12');
  });

  it('only overwrites country and desc when given', () => {
    const kept = blank();
    const replaced = blank();

    M.fillMissileObject_(kept, params());
    M.fillMissileObject_(replaced, params({ country: 'France', MissileDesc: 'M51' }));

    expect(kept.country).toBe('old');
    expect(kept.desc).toBe('old desc');
    expect(replaced.country).toBe('France');
    expect(replaced.desc).toBe('M51');
  });
});
