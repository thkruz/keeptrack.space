import { type BaseObject, SpaceObjectType } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { starName2Id } from '../star-lookup';

describe('starName2Id', () => {
  const star = { type: SpaceObjectType.STAR, name: 'Sirius' } as unknown as BaseObject;

  it('finds a star by name within the given index range', () => {
    expect(starName2Id([defaultSat, star], 'Sirius', 0, 2)).toBe(1);
  });

  it('returns null when the star is not in range', () => {
    // Range [0,1) excludes index 1.
    expect(starName2Id([defaultSat, star], 'Sirius', 0, 1)).toBeNull();
  });
});
