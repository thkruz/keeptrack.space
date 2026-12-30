import type { MeshModel } from '../mesh-manager';

export const hasModelGeometry = (model?: MeshModel | null): boolean => Boolean(model?.layout && model.geometry?.vertices?.length && model.geometry.indices?.length);

/** Renderer-owned description; loaders need not construct an OBJ library object. */
export interface MeshVertexLayout {
  stride: number;
  attributeMap: Record<string, { size: number; type: string; normalized: boolean; stride: number; offset: number }>;
}

export const MESH_ATTRIBUTES = {
  aVertexPosition: 'position',
  aVertexNormal: 'normal',
  aTextureCoord: 'uv',
  aAmbient: 'ambient',
  aDiffuse: 'diffuse',
  aSpecular: 'specular',
  aSpecularExponent: 'specularExponent',
};

/** Static GLB materials use the existing lighting shader, packed into one draw. */
export const GLB_VERTEX_FLOATS = 18;
export const GLB_VERTEX_LAYOUT: MeshVertexLayout = {
  stride: GLB_VERTEX_FLOATS * 4,
  attributeMap: Object.fromEntries(
    [
      ['position', 3, 0],
      ['normal', 3, 3],
      ['ambient', 3, 6],
      ['diffuse', 3, 9],
      ['uv', 2, 12],
      ['specular', 3, 14],
      ['specularExponent', 1, 17],
    ].map(([key, size, offset]) => [key, { size: Number(size), offset: Number(offset) * 4, stride: GLB_VERTEX_FLOATS * 4, type: 'FLOAT', normalized: false }])
  ),
};
