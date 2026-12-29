import { vec3 } from 'gl-matrix';
import type { Texture } from 'three/webgpu';
import { v4 as uuidv4 } from 'uuid';

export interface MaterialParameters {
  type?: string;
  ambient?: vec3;
  diffuse?: vec3;
  specular?: vec3;
  specularExponent?: number;
}

export class Material {
  id: number;
  uuid: string;
  type: string;
  map: Texture | null = null;
  alphaMap: Texture | null = null;
  static id = -1;
  ambient?: vec3;
  diffuse?: vec3;
  specular?: vec3;
  specularExponent?: number;

  constructor(parameters: MaterialParameters) {
    this.id = Material.id++;
    this.uuid = uuidv4();
    this.type = parameters?.type || 'Material';
    this.ambient = parameters?.ambient;
    this.diffuse = parameters?.diffuse;
    this.specular = parameters?.specular;
    this.specularExponent = parameters?.specularExponent;
  }
}
