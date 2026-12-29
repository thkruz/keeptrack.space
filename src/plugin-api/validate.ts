/**
 * Input checks shared by the Plugin API 2.0 commands. A bad value throws before the command touches the app:
 * `RangeError` for a number that is not finite or is out of range, `TypeError` for a value of the wrong kind.
 * A missing service throws {@link PluginApiUnavailableError} from the command itself.
 */

/** Throw a RangeError unless `value` is a finite number. */
export function requireFinite(fn: string, name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${fn}: ${name} must be a finite number (got ${String(value)})`);
  }

  return value;
}

/** Throw a RangeError unless `value` is a finite number from `min` to `max`, inclusive. */
export function requireInRange(fn: string, name: string, value: unknown, min: number, max: number): number {
  const n = requireFinite(fn, name, value);

  if (n < min || n > max) {
    throw new RangeError(`${fn}: ${name} must be from ${min} to ${max} (got ${n})`);
  }

  return n;
}

/** Throw a RangeError unless `value` is an integer of at least `min`. */
export function requireInteger(fn: string, name: string, value: unknown, min: number): number {
  const n = requireFinite(fn, name, value);

  if (!Number.isInteger(n) || n < min) {
    throw new RangeError(`${fn}: ${name} must be an integer of at least ${min} (got ${n})`);
  }

  return n;
}

/** Throw a RangeError unless `value` is a Date holding a valid time. */
export function requireValidDate(fn: string, name: string, value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError(`${fn}: ${name} must be a valid Date`);
  }

  return value;
}

/** Throw a TypeError unless `value` is a string. */
export function requireString(fn: string, name: string, value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${fn}: ${name} must be a string`);
  }

  return value;
}

/** Throw a TypeError unless `value` is an array, and a RangeError unless every entry is a non-negative integer. */
export function requireIdList(fn: string, name: string, value: unknown): readonly number[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${fn}: ${name} must be an array of catalog indices`);
  }
  for (const id of value) {
    requireInteger(fn, `${name} entry`, id, 0);
  }

  return value;
}

/** Throw a TypeError unless `value` is a NORAD number (finite integer) or a non-empty string. */
export function requireNorad(fn: string, value: unknown): number | string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  if (typeof value === 'number') {
    return requireInteger(fn, 'norad', value, 0);
  }

  throw new TypeError(`${fn}: norad must be a catalog number or a non-empty string`);
}

/** Throws a TypeError when `value` is not a function. */
export function requireFunction(fn: string, name: string, value: unknown): void {
  if (typeof value !== 'function') {
    throw new TypeError(`${fn}: ${name} must be a function, got ${typeof value}`);
  }
}
