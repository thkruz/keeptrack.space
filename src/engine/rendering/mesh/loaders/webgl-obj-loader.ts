import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { vec3 } from 'gl-matrix';
import { MeshMap, OBJ } from 'webgl-obj-loader';
import { BufferAttribute } from '../../buffer-attribute';
import { Material } from '../../material';
import type { MeshModel } from '../../mesh-manager';
import { computeMeshBounds } from '../mesh-bounds';
import { MeshLoader } from '../mesh-loader';

export class OBJLoader extends MeshLoader {
  supports(extension: string): boolean {
    return extension === '.obj';
  }

  // biome-ignore lint/suspicious/useAwait: MeshLoader contract; async keeps a sync throw from OBJ.downloadModels flowing into the registry's promise-based failure bookkeeping
  async load(meshName: string, url: string): Promise<MeshModel | null> {
    const meshFile = {
      obj: url,
      mtl: url.replace('.obj', '.mtl'),
    };

    return OBJ.downloadModels([meshFile]).then((mesh: MeshMap) => this.parseOBJ(meshName, mesh));
  }

  private parseOBJ(meshName: string, mesh: MeshMap): MeshModel | null {
    try {
      const layout = new OBJ.Layout(
        OBJ.Layout.POSITION,
        OBJ.Layout.NORMAL,
        OBJ.Layout.AMBIENT,
        OBJ.Layout.DIFFUSE,
        OBJ.Layout.UV,
        OBJ.Layout.SPECULAR,
        OBJ.Layout.SPECULAR_EXPONENT
      );

      const vertexData = mesh[meshName].makeBufferData(layout);

      /*
       * OBJ positions are authored in real meters (1:1). World units are km, so
       * convert with the true physical factor: 1 m = 0.001 km. Meshes therefore
       * render at lifelike physical size (no visibility exaggeration).
       * Find the position attribute in the layout.
       */
      const positionAttr = layout.attributeMap[OBJ.Layout.POSITION.key];

      /*
       * vertexData is an ArrayBuffer: this view writes into it
       */
      const vertexArray = new Float32Array(vertexData);

      if (positionAttr) {
        // For each vertex, scale the position components

        for (let i = 0; i < vertexArray.length; i += layout.stride / 4) {
          // positionAttr.offset is in bytes, convert to floats
          const posOffset = positionAttr.offset / 4;

          vertexArray[i + posOffset + 0] *= 0.001;
          vertexArray[i + posOffset + 1] *= 0.001;
          vertexArray[i + posOffset + 2] *= 0.001;
        }
      }

      const numItems = vertexData.numItems as number;

      const useUint32 = numItems > 65535;
      /** What the index buffer holds: the parts in the order of their materials */
      let indices: Uint16Array | Uint32Array;

      if (useUint32) {
        // Build Uint32Array directly from raw indices to avoid Uint16 truncation
        const materialIndicesValues = Object.values(mesh[meshName].materialIndices) as number[];
        const rawIndices = ([] as number[]).concat(...materialIndicesValues.map((mtlIdx) => mesh[meshName].indicesPerMaterial[mtlIdx]));

        indices = new Uint32Array(rawIndices);
      } else {
        const indexData = mesh[meshName].makeIndexBufferDataForMaterials(...Object.values(mesh[meshName].materialIndices));

        indices = new Uint16Array(indexData);
      }

      return {
        id: -1,
        name: meshName,
        mesh: mesh[meshName],
        layout,
        // Same 0.001 m -> km factor as the vertex buffer above, so the box matches aVertexPosition.
        bounds: computeMeshBounds(mesh[meshName].vertices ?? [], 0.001),
        geometry: {
          vertices: vertexArray,
          positions: new Float32Array(mesh[meshName].vertices),
          normals: new Float32Array(mesh[meshName].vertexNormals),
          uvs: new Float32Array(mesh[meshName].textures),
          indices,
          attributes: {
            positions: new BufferAttribute({ location: 0, vertices: 3, offset: 0, stride: layout.stride }),
            normals: new BufferAttribute({ location: 1, vertices: 3, offset: 12, stride: layout.stride }),
            uvs: new BufferAttribute({ location: 2, vertices: 2, offset: 24, stride: layout.stride }),
          },
        },
        material: new Material({
          ambient: vec3.fromValues(0.2, 0.2, 0.2),
          diffuse: vec3.fromValues(0.8, 0.8, 0.8),
          specular: vec3.fromValues(1.0, 1.0, 1.0),
          specularExponent: 32,
        }),
      };
    } catch (error) {
      errorManagerInstance.log(error);

      return null;
    }
  }
}
