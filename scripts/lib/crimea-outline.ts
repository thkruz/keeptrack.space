/**
 * Natural Earth draws de facto control, so its admin-0 file stores Crimea as a
 * piece of Russia. Crimea is part of Ukraine. This moves it, and joins the two
 * outlines so no border is drawn between them.
 */
type Position = number[];
type Ring = Position[];
type Polygon = Ring[];

export interface OutlineFeature {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown } | null;
}

const SIMFEROPOL: Position = [34.1, 44.95];

const same = (a: Position, b: Position): boolean => a[0] === b[0] && a[1] === b[1];
const has = (ring: Ring, point: Position): boolean => ring.some((p) => same(p, point));

const contains = (ring: Ring, [x, y]: Position): boolean => {
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];

    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }

  return inside;
};

/** Joins two closed rings along the border they share, or returns null if they do not share one. */
const joinRings = (a: Ring, b: Ring): Ring | null => {
  const main = a.slice(0, -1);
  const add = b.slice(0, -1);
  // Start the main ring off the shared border, so the border is one unbroken run.
  const start = main.findIndex((p) => !has(add, p));
  const ring = [...main.slice(start), ...main.slice(0, start)];
  const first = ring.findIndex((p) => has(add, p));
  const last = ring.findLastIndex((p) => has(add, p));

  if (first < 0 || first === last || !ring.slice(first, last + 1).every((p) => has(add, p))) {
    return null;
  }

  const at = add.findIndex((p) => same(p, ring[first]));
  const turned = [...add.slice(at), ...add.slice(0, at)];
  const end = turned.findIndex((p) => same(p, ring[last]));
  // One way round is the shared border; the other is the coast. Keep the coast.
  const one = turned.slice(0, end + 1);
  const other = [turned[0], ...turned.slice(end).reverse()];
  const coast = one.some((p) => !has(main, p)) ? one : other;
  const joined = [...ring.slice(0, first), ...coast, ...ring.slice(last + 1)];

  return [...joined, joined[0]];
};

const polygonsOf = (feature: OutlineFeature): Polygon[] => {
  if (!feature.geometry) {
    return [];
  }

  return feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates as Polygon] : (feature.geometry.coordinates as Polygon[]);
};

/** Edits the features in place. Does nothing if Crimea is already part of Ukraine; throws if it ends up anywhere else. */
export const moveCrimeaToUkraine = (features: OutlineFeature[]): void => {
  const russia = features.find((f) => f.properties.name === 'Russia');
  const ukraine = features.find((f) => f.properties.name === 'Ukraine');

  if (!russia || !ukraine) {
    throw new Error('Country outlines: Russia or Ukraine is missing');
  }

  const crimea = polygonsOf(russia).find((polygon) => contains(polygon[0], SIMFEROPOL));

  if (crimea) {
    let isJoined = false;
    const polygons = polygonsOf(ukraine).map((polygon) => {
      const ring = isJoined ? null : joinRings(polygon[0], crimea[0]);

      isJoined ||= ring !== null;

      return ring ? [ring, ...polygon.slice(1)] : polygon;
    });

    russia.geometry = { type: 'MultiPolygon', coordinates: polygonsOf(russia).filter((polygon) => polygon !== crimea) };
    ukraine.geometry = { type: 'MultiPolygon', coordinates: isJoined ? polygons : [...polygons, crimea] };
  }

  if (!polygonsOf(ukraine).some((polygon) => contains(polygon[0], SIMFEROPOL))) {
    throw new Error('Country outlines: Crimea is not inside Ukraine');
  }
};
