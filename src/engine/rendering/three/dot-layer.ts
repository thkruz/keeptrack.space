import type { PickBox } from '@app/engine/rendering/dots-manager';
import { CpuStage, FrameProfiler, GpuStage } from '@app/engine/utils/frame-profiler';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import { DotMaterials } from './dot-materials';
import type { DotData, DotExtension, DotMode, DotShape, DotView } from './dot-types';
import { getDotExtensionLoader } from './dots';
import type { PaneRect, ThreeHost, ThreeView } from './three-host';

const POLAR_RADIUS_KM = 6356.752314245;
/** With more single colors than this, sending all of them is simpler. */
const MAX_SINGLE_COLORS = 64;
/** With more dots in full precision than this, sending the whole array is cheaper than one write for each. */
const MAX_SINGLE_RESTS = 64;
const BITS_PER_GLYPH = 4;
const GLYPHS_PER_WORD = 32 / BITS_PER_GLYPH;
const IDENTITY = mat4.create();

/** Objects that are drawn together, prepared one after the other */
interface Pass {
  scene: THREE.Scene;
  state: 'cold' | 'compiling' | 'ready' | 'failed';
  waiting: THREE.Mesh[];
}

interface PickView {
  view: DotView;
  pane: PaneRect;
}

const prepare = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, material);

  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false;

  return mesh;
};

const toScene = (...meshes: THREE.Mesh[]): Pass => {
  const scene = new THREE.Scene();

  scene.matrixAutoUpdate = false;
  scene.matrixWorldAutoUpdate = false;
  scene.add(...meshes);

  return { scene, state: 'cold', waiting: [...meshes] };
};

const createEarth = (): THREE.BufferGeometry => new THREE.SphereGeometry(1, 256, 128).rotateX(Math.PI / 2).scale(RADIUS_OF_EARTH, RADIUS_OF_EARTH, POLAR_RADIUS_KM);

const contains = ({ x, y, width, height }: PaneRect, px: number, py: number): boolean => px >= x && px < x + width && py >= y && py < y + height;

/**
 * Draws all satellites, stars and planets as one instanced square.
 *
 * Picking works on demand: {@link pick} draws the numbers of the dots around the pointer into a small picture of its own,
 * with the view of the last frame.
 */
export class DotLayer {
  private readonly materials_ = new Map<DotShape, DotMaterials>();
  private readonly passes_ = new Map<string, Pass>();
  private geometry_ = new THREE.InstancedBufferGeometry();
  private earth_: THREE.BufferGeometry | null = null;
  private capacity_ = 0;
  private position_ = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
  private positionRest_ = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
  /** Dots with an entry in {@link positionRest_} */
  private restIds_: number[] = [];
  private color_ = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
  private info_ = new THREE.InstancedBufferAttribute(new Uint8Array(4), 4, true);
  private bytes_ = new THREE.InstancedBufferAttribute(new Uint8Array(4), 4, true);
  private areBytesNew_ = true;
  private colorVersion_ = -1;
  private statusVersion_ = -1;
  private editVersion_ = -1;
  private bodies_: { first: number; last: number; words: Int32Array | null } = { first: -1, last: -1, words: null };
  private positionFrame_ = -1;
  private loader_: (() => Promise<DotExtension>) | null = null;
  private extension_: DotExtension | null = null;
  private pickTarget_: THREE.RenderTarget | null = null;
  private pickViews_: PickView[] = [];
  private pickEpoch_ = 0;
  private pickFrame_ = -1;
  private shape_: DotShape | null = null;

  constructor(private readonly host_: ThreeHost) {}

  /**
   * Draws the dots of one pane.
   * @param frame number of the frame; positions are sent once per frame. Null sends them now.
   * @returns false while the shaders are being prepared, or after a failure reported to the host.
   */
  draw(data: DotData, view: DotView, shape: DotShape, frame: number | null, isPickable: boolean, debugIds = false): boolean {
    // A cold shader in one pane must not expose picks from a previous frame.
    if (frame === null || frame !== this.pickFrame_) {
      this.pickViews_ = [];
      this.pickFrame_ = frame ?? -1;
    }
    if (!this.isExtensionReady_() || data.positions.length < 3) {
      return false;
    }
    this.shape_ = shape;
    const extension = this.extension_?.isActive ? this.extension_ : null;
    const materials = this.getMaterials_(shape);
    const dots = this.getPass_(`dots ${view.mode} ${view.style} ${extension ? 1 : 0}`, () => materials.createDots(view.mode, view.style, extension));
    const ids = this.getIds_(view.mode, materials);

    if ([dots, ids].some(({ state }) => state === 'compiling' || state === 'failed')) {
      return false;
    }
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.dotBuffers);
    this.update_(data, view.count, frame, extension);
    profiler.endCpu(CpuStage.dotBuffers);

    const pane = view.pane ?? this.host_.canvasRect;
    const threeView: ThreeView = { projection: view.matrix, view: IDENTITY, pane: view.pane, stage: GpuStage.dots };

    materials.uniforms.set(view, pane, null);
    if (!this.isWarm_(dots, threeView) || !this.isWarm_(ids, threeView, this.getPickTarget_())) {
      return false;
    }
    if (isPickable) {
      this.rememberView_(view, pane);
    }
    this.host_.render(debugIds ? ids.scene : dots.scene, threeView);

    return true;
  }

  /** Forgets the last frame, so {@link canPick} is false until the next one. */
  forget(): void {
    this.pickEpoch_++;
    this.positionFrame_ = -1;
    this.pickViews_ = [];
  }

  /** True when the last frame drew its dots here. */
  get canPick(): boolean {
    return this.pickViews_.length > 0;
  }

  /**
   * Draws the numbers of the dots in the box and reads them.
   * @returns four bytes per pixel, bottom row first: the number plus one, lowest byte first, or 0. Null when there is nothing to read.
   */
  async pick(box: PickBox): Promise<Uint8Array | null> {
    // The last pane drawn is on top.
    const epoch = this.pickEpoch_;
    const panes = [...this.pickViews_].reverse();
    const at = (x: number, y: number) => panes.find(({ pane }) => contains(pane, x, y));
    const found = at(box.cx, box.cy);

    if (!found || !this.shape_) {
      return null;
    }
    const materials = this.getMaterials_(this.shape_);
    const pass = this.getIds_(found.view.mode, materials);

    if (pass.state !== 'ready') {
      return null;
    }
    const target = this.getPickTarget_(box.size);

    materials.uniforms.set(found.view, found.pane, box);

    const bytes = await this.host_.renderAndRead(pass.scene, target, GpuStage.picking);

    if (!bytes || epoch !== this.pickEpoch_) {
      return null;
    }
    // The crop extends outside its viewport at a split or picture-in-picture edge.
    // Reject pixels owned by another camera, including an overlay above the base pane.
    if (found.view.pane) {
      for (let row = 0; row < box.size; row++) {
        for (let column = 0; column < box.size; column++) {
          if (at(box.x0 + column, box.y0 + row) !== found) {
            const start = (row * box.size + column) * 4;

            bytes.fill(0, start, start + 4);
          }
        }
      }
    }

    return bytes;
  }

  private rememberView_(view: DotView, pane: PaneRect): void {
    const copy = {
      ...view,
      matrix: mat4.clone(view.matrix),
      offset: Array.from(view.offset),
      camera: Array.from(view.camera),
      sensorEcef: Array.from(view.sensorEcef),
      ecefToEnu: Array.from(view.ecefToEnu),
    };

    this.pickViews_.push({ view: copy, pane: { ...pane } });
  }

  /** False while an extension is being loaded. It also has to stay false after a failure, or the dots would look wrong. */
  private isExtensionReady_(): boolean {
    const loader = getDotExtensionLoader();

    if (loader !== this.loader_) {
      this.loader_ = loader;
      this.extension_ = null;
      this.areBytesNew_ = true;
      for (const key of [...this.passes_.keys()].filter((name) => name.startsWith('dots') && name.endsWith('1'))) {
        this.passes_.delete(key);
      }
      loader?.().then(
        (extension) => {
          if (this.loader_ === loader) {
            this.extension_ = extension;
          }
        },
        (error: unknown) => {
          if (loader === this.loader_) {
            this.host_.fail(error);
          }
        }
      );
    }

    return !loader || this.extension_ !== null;
  }

  private getMaterials_(shape: DotShape): DotMaterials {
    let materials = this.materials_.get(shape);

    if (!materials) {
      materials = new DotMaterials(shape, this.host_.depth, this.host_.isWebGpu);
      this.materials_.set(shape, materials);
    }

    return materials;
  }

  private getIds_(mode: DotMode, materials: DotMaterials): Pass {
    // The flat views have no globe that hides anything.
    return this.getPass_(`ids ${mode}`, () => materials.createIds(mode), mode === 'globe' ? () => prepare((this.earth_ ??= createEarth()), materials.createEarth()) : null);
  }

  private getPass_(key: string, create: () => THREE.Material, createEarthMesh: (() => THREE.Mesh) | null = null): Pass {
    let pass = this.passes_.get(key);

    if (!pass) {
      pass = toScene(prepare(this.geometry_, create()), ...(createEarthMesh ? [createEarthMesh()] : []));
      this.passes_.set(key, pass);
    }

    return pass;
  }

  /** Prepares one shader per call. See `ModelLayer.warmUp_` for the reason. */
  private isWarm_(pass: Pass, view: ThreeView, target?: THREE.RenderTarget): boolean {
    if (pass.state !== 'cold') {
      return pass.state === 'ready';
    }
    const mesh = pass.waiting[0];

    pass.state = 'compiling';
    this.host_.compile(mesh, view, target).then(
      () => {
        pass.waiting.shift();
        pass.state = pass.waiting.length > 0 ? 'cold' : 'ready';
      },
      (error: unknown) => {
        pass.state = 'failed';
        this.host_.fail(error);
      }
    );

    return false;
  }

  private getPickTarget_(size?: number): THREE.RenderTarget {
    this.pickTarget_ ??= new THREE.RenderTarget(size ?? 1, size ?? 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    if (size !== undefined && this.pickTarget_.width !== size) {
      this.pickTarget_.setSize(size, size);
    }

    return this.pickTarget_;
  }

  private update_(data: DotData, count: number, frame: number | null, extension: DotExtension | null): void {
    const capacity = Math.floor(data.positions.length / 3);

    if (capacity !== this.capacity_) {
      this.allocate_(capacity);
    }
    if (frame === null || frame !== this.positionFrame_) {
      this.positionFrame_ = frame ?? -1;
      this.position_.array = data.positions;
      this.position_.needsUpdate = true;
      this.updateRests_(data);
    }
    this.updateInfo_(data);
    this.updateColors_(data);
    if (extension) {
      extension.update();
      if (extension.fill(this.bytes_.array as Uint8Array, this.areBytesNew_)) {
        this.bytes_.needsUpdate = true;
      }
      this.areBytesNew_ = false;
    }
    this.geometry_.instanceCount = Math.min(count, capacity);
  }

  private allocate_(capacity: number): void {
    const old = this.geometry_;
    const geometry = new THREE.InstancedBufferGeometry();

    this.capacity_ = capacity;
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.position_ = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.positionRest_ = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.restIds_ = [];
    this.color_ = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.info_ = new THREE.InstancedBufferAttribute(new Uint8Array(capacity * 4), 4, true);
    this.bytes_ = new THREE.InstancedBufferAttribute(new Uint8Array(capacity * 4), 4, true);
    geometry.setAttribute('dotPosition', this.position_);
    geometry.setAttribute('dotPositionRest', this.positionRest_);
    geometry.setAttribute('dotColor', this.color_);
    geometry.setAttribute('dotInfo', this.info_);
    geometry.setAttribute('dotExtra', this.bytes_);
    this.geometry_ = geometry;
    this.areBytesNew_ = true;
    this.colorVersion_ = -1;
    this.statusVersion_ = -1;
    this.positionFrame_ = -1;
    for (const { scene } of this.passes_.values()) {
      for (const mesh of scene.children as THREE.Mesh[]) {
        if (mesh.geometry === old) {
          mesh.geometry = geometry;
        }
      }
    }
    old.dispose();
  }

  /** What the 32-bit positions leave out. Without it, craft at Mars jump by up to 16 km. */
  private updateRests_({ positions, exactPositions }: DotData): void {
    if (exactPositions.size === 0 && this.restIds_.length === 0) {
      return;
    }
    const attribute = this.positionRest_;
    const out = attribute.array as Float32Array;
    const ids = [...exactPositions.keys()].filter((id) => id < this.capacity_);
    const changed = new Set([...this.restIds_, ...ids]);

    attribute.clearUpdateRanges();
    for (const id of changed) {
      const exact = exactPositions.get(id);

      for (let axis = 0; axis < 3; axis++) {
        out[id * 3 + axis] = exact ? exact[axis] - positions[id * 3 + axis] : 0;
      }
      if (changed.size <= MAX_SINGLE_RESTS) {
        attribute.addUpdateRange(id * 3, 3);
      }
    }
    this.restIds_ = ids;
    attribute.needsUpdate = true;
  }

  private updateInfo_({ status, pickable, edits, firstBody, lastBody, glyphWords }: DotData): void {
    const bodies = this.bodies_;

    if (
      this.statusVersion_ === edits.statusVersion &&
      this.colorVersion_ === edits.colorVersion &&
      bodies.first === firstBody &&
      bodies.last === lastBody &&
      bodies.words === glyphWords
    ) {
      return;
    }
    this.statusVersion_ = edits.statusVersion;
    this.bodies_ = { first: firstBody, last: lastBody, words: glyphWords };
    const out = this.info_.array as Uint8Array;
    const count = Math.min(this.capacity_, status.length);
    const pickableCount = Math.min(this.capacity_, pickable.length);

    for (let i = 0; i < count; i++) {
      out[i * 4] = status[i];
    }
    for (let i = 0; i < pickableCount; i++) {
      out[i * 4 + 2] = pickable[i];
    }
    for (let i = 0; i < this.capacity_; i++) {
      out[i * 4 + 1] = 0;
    }
    if (firstBody >= 0) {
      const end = Math.min(lastBody, this.capacity_ - 1, firstBody + glyphWords.length * GLYPHS_PER_WORD - 1);

      for (let i = firstBody; i <= end; i++) {
        const slot = i - firstBody;

        out[i * 4 + 1] = (glyphWords[Math.floor(slot / GLYPHS_PER_WORD)] >>> ((slot % GLYPHS_PER_WORD) * BITS_PER_GLYPH)) & 15;
      }
    }
    this.info_.needsUpdate = true;
  }

  private updateColors_({ colors, edits }: DotData): void {
    const isNew = this.colorVersion_ !== edits.colorVersion;

    if (!isNew && this.editVersion_ === edits.editVersion) {
      return;
    }
    const attribute = this.color_;
    const out = attribute.array as Float32Array;

    this.colorVersion_ = edits.colorVersion;
    this.editVersion_ = edits.editVersion;
    if (isNew) {
      out.set(colors.length > out.length ? colors.subarray(0, out.length) : colors);
    }
    attribute.clearUpdateRanges();
    for (const [id, color] of edits.colors) {
      if (id >= 0 && id < this.capacity_) {
        out.set(color, id * 4);
        if (!isNew && edits.colors.size <= MAX_SINGLE_COLORS) {
          attribute.addUpdateRange(id * 4, 4);
        }
      }
    }
    attribute.needsUpdate = true;
  }
}
