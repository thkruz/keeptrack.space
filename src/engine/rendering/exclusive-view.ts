import { surfaceFor } from './graphics-device';
/** A first-party view drawing display colors straight to the host's current target. */
export interface ExclusiveView {
  resize(width: number, height: number): void;
  draw(gl: WebGL2RenderingContext, target: WebGLFramebuffer | null, simulationTime: Date): void;
  dispose(): void;
}

export class ExclusiveViewSlot {
  private view_: ExclusiveView | null = null;
  private width_ = 0;
  private height_ = 0;

  get active(): boolean {
    return this.view_ !== null;
  }

  /** Refuse to displace a different owner. A stale release cannot close a subsequent view. */
  acquire(view: ExclusiveView): () => void {
    if (this.active) {
      throw new Error('Exclusive view already in use');
    }
    this.view_ = view;
    this.width_ = this.height_ = 0;

    return () => {
      if (this.view_ === view) {
        this.view_ = null;
        view.dispose();
      }
    };
  }

  render(gl: WebGL2RenderingContext, target: WebGLFramebuffer | null, time: Date): void {
    const view = this.view_;

    if (!view || !surfaceFor(gl).drawingBufferWidth || !surfaceFor(gl).drawingBufferHeight) {
      return;
    }
    if (this.width_ !== surfaceFor(gl).drawingBufferWidth || this.height_ !== surfaceFor(gl).drawingBufferHeight) {
      this.width_ = surfaceFor(gl).drawingBufferWidth;
      this.height_ = surfaceFor(gl).drawingBufferHeight;
      view.resize(this.width_, this.height_);
    }
    view.draw(gl, target, time);
  }
}
