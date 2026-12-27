/** Versioned presentation and selection policy shared with the daily GP screen.
 * All distances in metres, speed in m/s, UTC timestamps at millisecond precision.
 * Pmax is computed by the screening provider. Slow passes never receive a score.
 */
export interface Body {
  id: number;
  name: string;
  status: string;
  gcatOwner?: string;
  gpPayload?: boolean;
  lengthM?: number;
  diameterM?: number;
  spanM?: number;
  slender?: boolean;
}

export interface Pass {
  a: number;
  b: number;
  utc: string;
  missM: number;
  speedMps: number;
  radiusM: number;
  pMax: number | null;
  extentPmax?: number;
}

export interface Screen {
  schema: 'keeptrack.close-approaches/1';
  source: 'mixed' | 'spacetrack' | 'spacetrack-gp';
  start: string;
  end: string;
  cutoff: string;
  objects: Body[];
  events: Pass[];
}

export const slowLimit = 100;

function family(body: Body) {
  // Only a numbered spacecraft, optionally with the catalog's [DTC] suffix.
  return /^(STARLINK|ONEWEB)-\d+(?: \[DTC\])?$/u.exec(body.name.trim().toUpperCase())?.[1];
}

export function operatingFleet(body: Body) {
  // Without corroborating ownership, retain even a named spacecraft in the review list.
  const name = family(body);

  // Space-Track GP reports payload type but no operational status. Preserve unknown status.
  if ((body.status !== '+' && !body.gpPayload) || !body.gcatOwner) {
    return undefined;
  }
  if (name === 'STARLINK' && body.gcatOwner === 'SPXS') {
    return name;
  }

  return name === 'ONEWEB' && ['ONEWEB', 'ONEWEBN', 'ONEWEBE'].includes(body.gcatOwner) ? name : undefined;
}

export function isInternal(first: Body, second: Body): boolean {
  const group = operatingFleet(first);

  return Boolean(group) && group === operatingFleet(second);
}

export function bodySize(body: Body) {
  // Keep one nominal per-spacecraft scenario for the fleet. Report the catalog
  // envelope as a sensitivity case, never silently substitute it for that scenario.
  return family(body) === 'STARLINK' ? { radiusM: 10, basis: 'fleet' } : envelope(body);
}

export function envelope(body: Body) {
  // NASA deployed extents. See SCREENING.md for dimensions, caveats and sources.
  if (body.id === 20580) {
    return { radiusM: Math.hypot(13.2, 18.4, 4.2) / 2, basis: 'assembly' };
  }
  if (body.id === 25544) {
    return { radiusM: Math.hypot(109, 73) / 2, basis: 'assembly' };
  }

  const { lengthM, diameterM, spanM } = body;
  const axes = [lengthM, diameterM, body.slender ? undefined : spanM].filter((v): v is number => typeof v === 'number');

  if (axes.length) {
    const measured = axes.length === 3 ? 'dimensions' : 'partial';
    const basis = body.slender ? 'body' : measured;

    return { radiusM: Math.hypot(...axes) / 2, basis };
  }

  return family(body) === 'STARLINK' ? { radiusM: 10, basis: 'fleet' } : { radiusM: 1, basis: 'fallback' };
}

function valid(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('Invalid KeepTrack screening file');
  }
}

function timestamp(value: string): number {
  const ms = Date.parse(value);

  valid(Number.isFinite(ms) && new Date(ms).toISOString() === value);

  return ms;
}

function bounded(value: number, ceiling: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= ceiling;
}

function pairKey(event: Pass) {
  return `${Math.min(event.a, event.b)}/${Math.max(event.a, event.b)}`;
}

function checkBody(body: Body) {
  valid(Number.isSafeInteger(body.id) && body.id > 0 && body.id <= 999999999);
  valid(typeof body.name === 'string' && body.name.length <= 160 && typeof body.status === 'string' && body.status.length <= 1);
  valid(typeof body.gcatOwner === 'undefined' || (typeof body.gcatOwner === 'string' && body.gcatOwner.length <= 80));
  valid(typeof body.gpPayload === 'undefined' || typeof body.gpPayload === 'boolean');
  valid(typeof body.slender === 'undefined' || typeof body.slender === 'boolean');
  for (const axis of [body.lengthM, body.diameterM, body.spanM]) {
    valid(typeof axis === 'undefined' || (bounded(axis, 2000) && axis > 0));
  }
}

/** Validate the entire file before changing the active view. Reject incompatible sizing versions. */
export function parseScreen(input: unknown): Screen {
  const data = input as Screen;

  valid(data?.schema === 'keeptrack.close-approaches/1' && (data.source === 'mixed' || data.source === 'spacetrack' || data.source === 'spacetrack-gp'));
  const start = timestamp(data.start);
  const end = timestamp(data.end);

  valid(timestamp(data.cutoff) <= start && end > start && end - start <= 7 * 86400000);
  valid(Array.isArray(data.objects) && data.objects.length <= 50000 && Array.isArray(data.events) && data.events.length <= 50000);

  const sizes = new Map<number, number>();

  for (const body of data.objects) {
    checkBody(body);
    valid(data.source === 'spacetrack-gp' ? body.status === '' && typeof body.gpPayload === 'boolean' : typeof body.gpPayload === 'undefined');
    valid(!sizes.has(body.id));
    sizes.set(body.id, bodySize(body).radiusM);
  }

  const seen = new Set<string>();

  for (const event of data.events) {
    const a = sizes.get(event.a);
    const b = sizes.get(event.b);
    const t = timestamp(event.utc);
    const key = `${pairKey(event)}@${event.utc}`;

    valid(a && b && event.a !== event.b && !seen.has(key) && t >= start && t < end);
    valid(bounded(event.missM, 5000) && bounded(event.speedMps, 25000));
    valid(Number.isFinite(event.radiusM) && Math.abs(event.radiusM - (a + b)) < 1e-6);
    valid(event.speedMps < slowLimit ? event.pMax === null : typeof event.pMax === 'number' && bounded(event.pMax, 1));
    if (typeof event.extentPmax !== 'undefined') {
      valid(event.pMax !== null && bounded(event.extentPmax, 1));
    }
    seen.add(key);
  }

  return data;
}

function compareTime(x: Pass, y: Pass) {
  return x.utc.localeCompare(y.utc) || x.a - y.a || x.b - y.b;
}

/** Rank before truncation. A busy fleet must never crowd other operators out of their own list. */
export function views(screen: Screen) {
  const bodies = new Map(screen.objects.map((body) => [body.id, body]));
  const grouped = new Map<string, Pass[]>();
  const fast: Pass[] = [];

  for (const event of screen.events) {
    if (event.speedMps < slowLimit) {
      const key = pairKey(event);
      const passes = grouped.get(key) ?? [];

      passes.push(event);
      grouped.set(key, passes);
    } else {
      fast.push(event);
    }
  }

  fast.sort((x, y) => (y.pMax ?? 0) - (x.pMax ?? 0) || compareTime(x, y));
  const internal: Pass[] = [];
  const other: Pass[] = [];

  for (const event of fast) {
    const a = bodies.get(event.a);
    const b = bodies.get(event.b);

    valid(a && b);
    (isInternal(a, b) ? internal : other).push(event);
  }

  const byDistance = (x: Pass, y: Pass) => x.missM - y.missM || compareTime(x, y);
  const slow = Array.from(grouped.values(), (passes) => passes.sort(byDistance)).sort((x, y) => byDistance(x[0], y[0]));

  return { bodies, all: fast.slice(0, 500), internal: internal.slice(0, 500), other: other.slice(0, 500), slow };
}
