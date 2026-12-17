import { isBoundOrbitState, isPlausibleConjunction } from '@app/app/analysis/conjunction-plausibility';

const leo = { position: { x: 6925, y: 0, z: 0 }, velocity: { x: 0, y: 7.6, z: 0 } };

describe('conjunction plausibility', () => {
  it('accepts an ordinary low Earth orbit state', () => {
    expect(isBoundOrbitState(leo)).toBe(true);
  });

  it('rejects the decayed element set observed for object 270130 (105,600 km/s at 6,925 km)', () => {
    const decayed = {
      position: { x: 1669.27, y: 5810.9, z: 3377.98 },
      velocity: { x: 97703.26, y: 15889.23, z: -36783.44 },
    };

    expect(isBoundOrbitState(decayed)).toBe(false);
    expect(isPlausibleConjunction({ primaryState: leo, secondaryState: decayed })).toBe(false);
  });

  it('rejects non-finite states and states inside the Earth', () => {
    expect(isBoundOrbitState({ position: { x: Number.NaN, y: 0, z: 0 }, velocity: { x: 0, y: 7, z: 0 } })).toBe(false);
    expect(isBoundOrbitState({ position: { x: 3000, y: 0, z: 0 }, velocity: { x: 0, y: 7, z: 0 } })).toBe(false);
  });

  it('accepts a conjunction whose two states are both bound', () => {
    expect(isPlausibleConjunction({ primaryState: leo, secondaryState: { ...leo, velocity: { x: 0, y: -7.6, z: 0 } } })).toBe(true);
  });
});
