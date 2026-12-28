import { DataTexture, type Texture } from 'three/webgpu';
import type { GraphicsDevice } from './graphics-device';
import { Material, MaterialParameters } from './material';
import { StaticImages } from './three/static-images';

export interface ShaderMaterialParameters extends MaterialParameters {
  uniforms?: Record<string, WebGLUniformLocation> | undefined;
  vertexShader?: string;
  fragmentShader?: string;
  linewidth?: number;
  wireframe?: boolean;
  wireframeLinewidth?: number;
  lights?: boolean;
  clipping?: boolean;
  fog?: boolean;
  map?: Texture | null;
  image?: HTMLImageElement;
  alphaMap?: Texture;
  alphaImage?: HTMLImageElement;
  textureType?: 'flat' | 'image';
  extensions?: {
    derivatives?: boolean;
    fragDepth?: boolean;
    drawBuffers?: boolean;
    shaderTextureLOD?: boolean;
  };
}
export class ShaderMaterial extends Material {
  constructor(
    private readonly graphics_: GraphicsDevice,
    parameters?: ShaderMaterialParameters
  ) {
    super({ ...parameters, type: 'ShaderMaterial' });

    this.uniforms = parameters?.uniforms || {};
    this.uniforms = {
      ...this.uniforms,
      modelMatrix: null as unknown as WebGLUniformLocation,
      modelViewMatrix: null as unknown as WebGLUniformLocation,
      projectionMatrix: null as unknown as WebGLUniformLocation,
      viewMatrix: null as unknown as WebGLUniformLocation,
      normalMatrix: null as unknown as WebGLUniformLocation,
      cameraPosition: null as unknown as WebGLUniformLocation,
      worldOffset: null as unknown as WebGLUniformLocation,
      logDepthBufFC: null as unknown as WebGLUniformLocation,
    };

    this.vertexShader = parameters?.vertexShader || '';
    this.fragmentShader = parameters?.fragmentShader || '';
    const type = parameters?.textureType;
    this.map = this.picture_(parameters?.map, type, parameters?.image, 'Image is required when map is provided');
    this.alphaMap = this.picture_(parameters?.alphaMap, type, parameters?.alphaImage, 'Alpha image is required when alphaMap is provided');
  }

  private picture_(map: Texture | null | undefined, type: ShaderMaterialParameters['textureType'], image: HTMLImageElement | undefined, missing: string): Texture | null {
    if (!map) {
      return null;
    }
    if (type === 'flat') {
      const { drawingBufferWidth: width, drawingBufferHeight: height } = this.graphics_;
      const flat = new DataTexture(new Uint8Array(width * height * 4), width, height);
      flat.needsUpdate = true;
      return flat;
    }
    if (type === 'image') {
      if (!image) {
        throw new Error(missing);
      }
      StaticImages.configure(this.graphics_, map, image);
    }
    return map;
  }
}
