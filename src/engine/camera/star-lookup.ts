import { type BaseObject, SpaceObjectType } from '@ootk/src/main';

/**
 * Catalog index of the star named `starName` among `objects[starIndex1, starIndex2)`, or null when it is not there.
 * Internal to the camera (look at a star); not part of the plugin API.
 */
export function starName2Id(objects: readonly (BaseObject | null | undefined)[], starName: string, starIndex1: number, starIndex2: number): number | null {
  const i = objects.slice(starIndex1, starIndex2).findIndex((object) => object?.type === SpaceObjectType.STAR && object?.name === starName);

  return i === -1 ? null : i + starIndex1;
}
