import { describeSkyObject } from '@app/app/ui/sky-object-facts';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { type BaseObject, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const describeIt = (o: object) => describeSkyObject(o as BaseObject);

describe('describeSkyObject', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses the name people know a star by, and null for what the catalog lacks', () => {
    const star = { type: SpaceObjectType.STAR, name: 'β Ori', bayer: 'β', constellation: 'Ori', ra: 1, dec: 2, vmag: 0.12 };

    expect(describeIt({ ...star, pname: 'Rigel' })).toEqual({ kind: 'star', name: 'Rigel', magnitude: 0.12, temperatureK: null, ra: 1, dec: 2 });
    expect(describeIt({ ...star, pname: '' }).name).toBe('β Ori');
  });

  it('measures a moon from its planet and a planet from the Sun', () => {
    const bodies = {
      Moon: { parentBody: 'Earth', semiMajorAxisKm: 384_400, meanDistanceToSun: 1.5e8, orbitalPeriod: 86400 * 27, typeToString: () => 'Moon' },
      Mars: { parentBody: null, meanDistanceToSun: 2.28e8, orbitalPeriod: 86400 * 687, typeToString: () => 'Terrestrial' },
    };

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ deepSpaceSatellites: { 'Voyager 1': {} }, getBodyById: (id: keyof typeof bodies) => bodies[id] ?? null } as never);

    expect(describeIt({ type: SpaceObjectType.MOON, name: 'Moon' })).toMatchObject({ kind: 'body', parent: 'Earth', orbitRadiusKm: 384_400, orbitPeriodDays: 27 });
    expect(describeIt({ type: SpaceObjectType.TERRESTRIAL_PLANET, name: 'Mars' })).toMatchObject({
      parent: null,
      orbitRadiusKm: 2.28e8,
      orbitPeriodDays: 687,
      typeText: 'Terrestrial',
    });
    expect(describeIt({ type: SpaceObjectType.PAYLOAD, name: 'Voyager 1' })).toEqual({ kind: 'spacecraft', name: 'Voyager 1' });
    expect(describeIt({ type: SpaceObjectType.TERRESTRIAL_PLANET, name: 'Unknown' })).toMatchObject({ orbitRadiusKm: null, orbitPeriodDays: null, typeText: '' });
  });
});
