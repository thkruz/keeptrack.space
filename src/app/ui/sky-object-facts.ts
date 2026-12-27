import { HoverManager } from '@app/app/ui/hover-manager';
import type { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { SkyObject } from '@app/engine/events/sky-object';
import type { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { type BaseObject, SpaceObjectType, type Star } from '@ootk/src/main';

const finiteOrNull = (value: number | null | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** What the app knows about a star, planet, moon or far spacecraft, for the card that opens when it is clicked. */
export const describeSkyObject = (obj: BaseObject): SkyObject => {
  if (obj.type === SpaceObjectType.STAR) {
    const star = obj as Star;

    return {
      kind: 'star',
      name: HoverManager.starDisplayName(star),
      magnitude: finiteOrNull(star.vmag),
      temperatureK: finiteOrNull(star.colorTemp),
      ra: star.ra,
      dec: star.dec,
    };
  }

  const scene = ServiceLocator.getScene();

  if (scene?.deepSpaceSatellites?.[obj.name]) {
    return { kind: 'spacecraft', name: obj.name };
  }

  // Earth is not a CelestialBody; it has none of the moon fields read here, and a click never reaches it.
  const body = scene?.getBodyById?.(obj.name as SolarBody) as CelestialBody | null | undefined;
  const parent = body?.parentBody ?? null;
  const periodS = finiteOrNull(body?.orbitalPeriod);

  return {
    kind: 'body',
    name: obj.name as SolarBody,
    typeText: body?.typeToString() ?? '',
    parent,
    orbitRadiusKm: finiteOrNull(parent ? body?.semiMajorAxisKm : body?.meanDistanceToSun),
    orbitPeriodDays: periodS === null ? null : periodS / 86400,
  };
};
