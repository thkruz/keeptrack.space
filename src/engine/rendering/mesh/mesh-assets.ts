// An inventory generated from the asset directories for the active build edition.
const GLB_MODELS = new Set(typeof __GLB_MESH_NAMES__ === 'undefined' ? [] : __GLB_MESH_NAMES__);

export function meshAssetUrls(name: string, installDirectory: string): string[] {
  const base = `${installDirectory}meshes/${name}`;

  return GLB_MODELS.has(name) ? [`${base}.glb`, `${base}.obj`] : [`${base}.obj`];
}
