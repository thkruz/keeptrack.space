import { ModelResolver } from '@app/app/rendering/mesh/model-resolver';
import { Satellite, SpaceObjectType, TleLine1, TleLine2 } from '@ootk/src/main';

const makeSat = (id: number): Satellite =>
  Object.assign(Object.create(Satellite.prototype) as Satellite, {
    id,
    name: 'GENERIC SAT',
    sccNum: '99990',
    type: SpaceObjectType.PAYLOAD,
    bus: 'Unknown',
    intlDes: '2020-001A',
    shape: '',
    span: '',
    diameter: '',
    length: '',
    launchVehicle: '',
    tle1: '' as TleLine1,
    tle2: '' as TleLine2,
  });

describe('ModelResolver per-object override', () => {
  afterEach(() => {
    ModelResolver.setObjectModelOverride(7, null);
  });

  it('routes only the overridden object to the forced model', () => {
    const resolver = new ModelResolver();
    const before = resolver.resolve(makeSat(7));

    ModelResolver.setObjectModelOverride(7, 'santa-sleigh');

    expect(resolver.resolve(makeSat(7))).toBe('santa-sleigh');
    expect(ModelResolver.getObjectModelOverride(7)).toBe('santa-sleigh');
    expect(resolver.resolve(makeSat(8))).toBe(resolver.resolve(makeSat(8)));
    expect(resolver.resolve(makeSat(8))).not.toBe('santa-sleigh');

    ModelResolver.setObjectModelOverride(7, null);

    expect(resolver.resolve(makeSat(7))).toBe(before);
    expect(ModelResolver.getObjectModelOverride(7)).toBeNull();
  });
});
