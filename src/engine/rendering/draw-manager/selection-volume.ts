import { Scene } from '@app/engine/core/scene';
import type { BaseObject, KilometersPerSecond, TemeVec3 } from '@ootk/src/main';
import { mat4, vec3, type vec4 } from 'gl-matrix';
import type { SurfaceLayer } from '../three/surface-layer';
import type { SurfaceShape } from '../three/surface-types';

/** An indexed unit shape oriented along the satellite's radial, in-track and cross-track axes. */
export abstract class SelectionVolume {
  protected readonly halfAxes_: vec3 = [0, 0, 0];
  private readonly radial_ = vec3.create();
  private readonly along_ = vec3.create();
  private readonly normal_ = vec3.create();
  private readonly mvMatrix_ = mat4.create();
  private readonly color_ = [0.25, 0.25, 0.25, 0.5];
  private shape_: SurfaceShape | null = null;
  private valid_ = false;

  protected constructor(private readonly kind_: 'box' | 'ellipsoid') {}

  protected abstract get enabled_(): boolean;

  get isVisible(): boolean {
    return this.enabled_ && (this.halfAxes_[0] > 0 || this.halfAxes_[1] > 0 || this.halfAxes_[2] > 0);
  }

  get hasValidPose(): boolean {
    return this.valid_ && this.isVisible;
  }

  setColor(color: vec4): void {
    // Preserve the existing translucent overlays' premultiplied tint.
    for (let i = 0; i < 3; i++) {
      this.color_[i] = color[i] * color[3];
    }
    this.color_[3] = color[3];
  }

  update(obj: BaseObject | null): void {
    this.valid_ = false;
    if (!this.isVisible || !obj) {
      return;
    }

    const { position, velocity } = obj as unknown as { position?: TemeVec3; velocity?: TemeVec3<KilometersPerSecond> };
    if (!position || !velocity) {
      return;
    }

    const r = this.radial_,
      i = this.along_,
      c = this.normal_;
    vec3.set(r, position.x, position.y, position.z);
    vec3.set(i, velocity.x, velocity.y, velocity.z);
    vec3.cross(c, r, i);
    const length = vec3.length(c);

    if (!Number.isFinite(length) || length === 0) {
      return;
    }
    vec3.normalize(r, r);
    vec3.normalize(c, c);
    vec3.cross(i, c, r);

    const m = this.mvMatrix_;
    for (let k = 0; k < 3; k++) {
      m[k] = r[k] * this.halfAxes_[0];
      m[4 + k] = i[k] * this.halfAxes_[1];
      m[8 + k] = c[k] * this.halfAxes_[2];
    }
    m[12] = position.x;
    m[13] = position.y;
    m[14] = position.z;
    this.valid_ = true;
  }

  draw(surfaces: SurfaceLayer): void {
    if (!this.hasValidPose) {
      return;
    }
    this.shape_ ??= surfaces.createSelectionShape(this.kind_);
    surfaces.surface(this.shape_, { color: this.color_, matrix: this.mvMatrix_, shift: Scene.getInstance().worldShift, isOnTop: this.kind_ === 'box' });
  }
}
