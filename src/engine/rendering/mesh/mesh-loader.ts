import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import type { MeshModel } from '../mesh-manager';

export abstract class MeshLoader {
  abstract supports(extension: string): boolean;
  abstract load(meshName: string, url: string, graphics: GraphicsDevice): Promise<MeshModel | null>;
}
