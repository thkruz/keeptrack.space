import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { MeshModel } from '../mesh-manager';
import type { MeshLoader } from './mesh-loader';

export class MeshRegistry {
  private readonly meshes = new Map<string, MeshModel>();
  private readonly loaders = new Map<string, MeshLoader>();
  private readonly loadingPromises = new Map<string, Promise<MeshModel>>();
  private readonly failed = new Set<string>();

  registerLoader(loader: MeshLoader, extensions: string[]) {
    extensions.forEach((ext) => {
      this.loaders.set(ext, loader);
    });
  }

  get(meshName: string): MeshModel | undefined {
    return this.meshes.get(meshName);
  }

  /**
   * A load for this mesh is already in flight or has permanently failed. The
   * render loop calls load() every frame while a model is missing, so callers
   * use this to avoid re-dispatching (and re-logging) a load that is already
   * settled or doomed. Cached meshes are excluded because get() already returns
   * them, so callers never reach the load path for those.
   */
  isLoadingOrFailed(meshName: string): boolean {
    return this.loadingPromises.has(meshName) || this.failed.has(meshName);
  }

  // biome-ignore lint/suspicious/useAwait: called every frame by the render loop; async keeps the guard throws (failed/no-loader) surfacing as rejections instead of sync throws
  async load(meshName: string, url: string | string[], graphics: GraphicsDevice): Promise<MeshModel> {
    /*
     * The mesh is keyed by meshName everywhere (get()/set()), so the cache,
     * in-flight, and failure bookkeeping must all key by meshName too. Keying
     * any of them by url silently misses and re-fetches an already-loaded mesh.
     */
    if (this.meshes.has(meshName)) {
      return this.meshes.get(meshName)!;
    }

    /*
     * A previous attempt failed (e.g. the model file 404'd or the network
     * dropped). The render loop calls load() every frame, so without this guard
     * a single failure becomes a per-frame fetch + unhandled-rejection storm.
     */
    if (this.failed.has(meshName)) {
      throw new Error(`Mesh previously failed to load from ${url}`);
    }

    // Check if already loading
    if (this.loadingPromises.has(meshName)) {
      return this.loadingPromises.get(meshName)!;
    }

    // A GLB failure does not poison the cache before its OBJ fallback is tried.
    const promise = this.loadCandidates_(meshName, typeof url === 'string' ? [url] : url, graphics)
      .then((mesh) => {
        if (!mesh) {
          throw new Error(`Failed to load mesh from ${url}`);
        }

        this.meshes.set(meshName, mesh);
        this.loadingPromises.delete(meshName);

        return mesh;
      })
      .catch((error: unknown) => {
        // Drop the in-flight entry and remember the failure so we don't refetch every frame.
        this.loadingPromises.delete(meshName);
        this.failed.add(meshName);

        throw error;
      });

    this.loadingPromises.set(meshName, promise);

    return promise;
  }

  private getExtension(url: string): string {
    const path = url.split(/[?#]/u)[0];

    return path.substring(path.lastIndexOf('.')).toLowerCase();
  }

  private async loadCandidates_(name: string, urls: string[], graphics: GraphicsDevice): Promise<MeshModel> {
    let failure: unknown = new Error(`No mesh candidates for ${name}`);

    for (const url of urls) {
      try {
        const extension = this.getExtension(url);
        const loader = this.loaders.get(extension);

        if (!loader) {
          throw new Error(`No loader for ${extension}`);
        }
        // biome-ignore lint/performance/noAwaitInLoops: fallback must not download OBJ when GLB succeeds
        const model = await loader.load(name, url, graphics);

        if (!model) {
          throw new Error(`Failed to load mesh from ${url}`);
        }

        return model;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
