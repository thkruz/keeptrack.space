/**
 * Vector and matrix shapes the plugin API names in its signatures. Structurally the same as the `gl-matrix` types
 * (`vec3`, `vec4`, `mat4`), so a plugin may pass `gl-matrix` values without the API depending on that package's types.
 */
export interface IndexedNumbers extends Iterable<number> {
  readonly length: number;
  [index: number]: number;
}
export type PluginVec3 = [number, number, number] | IndexedNumbers;
export type PluginVec4 = [number, number, number, number] | IndexedNumbers;
export type PluginMat4 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number] | IndexedNumbers;

/**
 * Names for the vectors and matrices the API returns or fills in, and its read-only inputs. They have the same members as
 * `gl-matrix`'s `vec3`, `vec4`, `mat4` and the read-only forms, so a `gl-matrix` value is accepted where one is named and a result
 * can be passed on to `gl-matrix` functions, without the public declarations importing that package.
 */
export type Vec3Value = PluginVec3;
export type Vec4Value = PluginVec4;
export type Mat4Value = PluginMat4;
export type ReadonlyVec3Value = readonly [number, number, number] | IndexedNumbers;
export type ReadonlyMat4Value =
  | readonly [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]
  | IndexedNumbers;
