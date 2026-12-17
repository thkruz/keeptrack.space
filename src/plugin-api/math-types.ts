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
