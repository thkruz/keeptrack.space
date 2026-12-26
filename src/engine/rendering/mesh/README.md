# Satellite mesh formats

`mesh-assets.ts` selects GLB for migrated models and supplies their OBJ fallback. Other
models request OBJ directly. The registry caches successful loads, deduplicates concurrent
requests across the entire fallback sequence, and remembers failure only after every candidate fails.

The GLB loader supports embedded glTF 2.0 static triangle scenes, including
`EXT_meshopt_compression` and `KHR_mesh_quantization`:
node matrix/TRS hierarchies, multiple material primitives, indexed or nonindexed geometry,
interleaved attributes, normalized integer attributes, vertex colors, generated normals,
and 16/32-bit output indices. It flattens the default scene into shared buffers while
preserving PBR material draw ranges. Positions are authored in metres, Y-up, and converted to kilometres once.
Normal transforms use the inverse transpose; negative-determinant transforms reverse winding.

Opaque PBR supports base-color, metallic/roughness, normal and occlusion maps embedded as
PNG/JPEG or KTX2 through `KHR_texture_basisu`, using TEXCOORD_0. Base color uses sRGB GPU storage; material data maps remain linear.
Samplers, mipmaps, capped anisotropic filtering, normal scale, occlusion strength and
double-sided normals are supported. Normal mapping derives its tangent frame from UV and
position derivatives. The GGX/Smith/Schlick shader uses view-dependent highlights, Sun/eclipse
lighting and an analytical Earth-reflection lobe, with filmic tone mapping and sRGB output.
It does not include a captured environment map, self-shadowing or anisotropic BRDFs.
PBR removes the legacy Earthshine artistic gain before converting reflected irradiance
to approximate environment radiance; direct sunlight keeps its own irradiance scale.

Transparency, emissive materials, skinning,
morph targets, animations, sparse accessors, external buffers and required extensions
(other than the three listed above, including Draco) are rejected, allowing OBJ fallback.
Additional UV sets and texture transforms are rejected. Images are capped at 4096 pixels per
axis and 16 megapixels total before GPU upload; invalid images release allocated textures
and trigger OBJ fallback. `createImageBitmap` decodes asynchronously; texture upload occurs
once on the main thread. Image byte buffers are transferred from the GLB worker.
KTX2 supports embedded static 2D Basis LDR UASTC/ETC1S textures, with a complete mip chain
when mip filtering is requested. Dimensions must be multiples of four. Color-space metadata
must match the material slot. The worker lazily loads the local, version-matched Basis JS/WASM
runtime from `vendor/basis/` and transcodes to BC7, ASTC, ETC2, or RGBA in that preference order,
according to GPU capabilities. Precomputed mip levels upload directly; RGBA fallback preserves
PBR on devices without compressed formats. Invalid KTX2 or unavailable transcoder assets trigger
OBJ fallback. PNG/JPEG remain supported without loading the Basis runtime.
`PbrGpu.textureBytes` records texture payload allocation including mip levels, not total driver
VRAM, geometry, or temporary worker/WASM memory. `textureFormats` reports the chosen formats.
Legacy assets can preserve their shading exactly with optional material metadata:

```json
{"extras":{"keeptrackPhong":{"ambient":[1,1,1],"diffuse":[0.4,0.4,0.4],"specular":[0.5,0.5,0.5],"shininess":250}}}
```

These extras supplement standard glTF material factors; other glTF viewers can ignore them.
There are two ISS models, both 109 m wide with a centered origin:

| Model | File | Used by |
|---|---|---|
| High detail, 133,208 triangles | `iss.glb` in the Pro plugins repo | Pro builds |
| Low detail, 6,193 triangles | `public/meshes/iss.obj` and `iss.mtl` here | Free builds, and Pro builds when the GLB cannot load |

Both models, with their materials and textures, are Kruczek Labs' own work. The foil and fabric textures in the
GLB are built from two public domain (CC0) ambientCG images, Foil001 and Fabric048; the GLB records them.
Both point -Z forward (Harmony leads, the Russian segment trails), +Y away from Earth and -X to port (Kibo).
`iss-model-direction.test.ts` and the Pro `iss-glb.test.ts` check this. Do not add an `iss.obj` to the Pro
repo: it would replace the free model in Pro builds.

The GLB's PBR materials distinguish exposed alloy, off-white painted panels, dark spacecraft blankets
and solar cells. It has 24 surface groups and 18 embedded textures (14 KTX2, 4 PNG).
These are reference-informed illustrative details, not a dated flight configuration.

Tiangong follows the same rule: `tiangong.glb` (104,604 triangles) in the Pro repo, and `public/meshes/tiangong.obj`
and `tiangong.mtl` (17,358 triangles) here. One generator in the private `space-toys` repo writes both. It shows the
station with two Shenzhou and one Tianzhou docked.

Earth-pointing payloads use a geocentric local orbital frame. Author the Earth-facing deck on
local -Y, zenith on +Y, and forward on -Z (velocity projected onto the local horizontal).
Verify the deck normal against the vector from the satellite to Earth's center with manual
rotation zero, at multiple orbit positions, including an eccentric segment. Intentional antenna
cant is relative to the deck. This is a nominal display attitude. Unknown payload status uses
this pose. Explicitly nonoperational and decayed payloads retain simulated tumble.

GLB decompression, parsing, scene transforms, vertex packing, and bounds calculation run
in a lazy worker at `${installDirectory}js/glbDecodeWorker.js`. Input and output buffers
are transferred, not copied. Only GPU upload runs on the main thread. The worker is reused
for concurrent requests and terminated after 30 seconds idle. Worker startup failures,
decode errors, and 30-second timeouts reject into the registry's OBJ fallback. There is
no synchronous GLB fallback that could stall the main thread. Decoded Meshopt views are
limited to 128 MiB per asset before allocation.

The ISS uses lossless Meshopt attribute/index encoding without quantization after authoring.
Geometry reduction is performed offline selectively on the source assembly, preserving more
module detail while reducing overly dense tank and visiting-vehicle meshes. Meshopt reduces
raw bytes but does not guarantee smaller gzip transfers; compare compressed HTTP sizes
as well as decode latency when migrating another asset. The decoder is pinned to
`meshoptimizer` 1.3.0 and bundled only into the worker.

`MeshVertexLayout` is owned by the renderer. GLB does not fabricate an OBJ `Mesh` object.
Readiness, color rendering and occlusion use GPU buffers and layout descriptors. GLB uses
a 72-byte interleaved vertex stride; the legacy OBJ path keeps its 80-byte layout.

## Surfaces

Each PBR material gets a surface class (`surface-class.ts`) from its name, or from its PBR numbers when the name says
nothing: foil, solar cell, radiator, paint, metal, composite, hull, nozzle and so on. The shader (`surface-shader.ts`)
then adds detail for that class at real scale, projected from object space, so a model needs no texture coordinates or
images. Name materials after what they are made of (`GoldFoil`, `ThermalRadiators`, `CellGlass`).

- The tileable detail layers (`surface-textures.ts`) are generated once in the GLB worker. Nothing is downloaded.
- A material with its own roughness or normal map gets no procedural detail. A solar-cell image over 128 px keeps its colors.
- Shader branches must depend on uniforms only. WebGPU rejects texture lookups in per-pixel branches.
- `mesh-shadow.ts` draws two depth pictures of the selected model: one from the Sun (up to 2048 px, redrawn only when the
  model or Sun direction changes) for sharp shadows, and an atlas from 32 directions, drawn once per model, that darkens
  corners and gaps. `satelliteShadowQuality` sets their size. Both switch off on devices that cannot draw them.
- Metals reflect an analytic Earth (size, day side, clouds). There is no cube map.
- Below 10 m the mesh depth uses a series for `log2(1 + w)`. It needs a 32-bit float depth buffer to help. A 24-bit
  buffer still shows sawtooth edges on CubeSats.
