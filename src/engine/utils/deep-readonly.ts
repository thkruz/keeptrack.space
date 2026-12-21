/** Deeply read-only form of a plain data value (objects, arrays, tuples, maps and sets); functions pass through. */
export type DeepReadonly<T> = T extends string | number | boolean | bigint | symbol | null | undefined
  ? T // primitives, including branded numbers such as Degrees
  : T extends (...args: never[]) => unknown
    ? T
    : T extends ReadonlySet<infer U>
      ? ReadonlySet<DeepReadonly<U>>
      : T extends ReadonlyMap<infer K, infer V>
        ? ReadonlyMap<K, DeepReadonly<V>>
        : T extends object
          ? { readonly [P in keyof T]: DeepReadonly<T[P]> }
          : T;
