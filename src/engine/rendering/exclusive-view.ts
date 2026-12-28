import type { DrawingSize } from './graphics-device';
/** A first-party view drawing display colors straight to the host's current target. */
export interface ExclusiveView {
  resize(width: number, height: number): void;
  draw(simulationTime: Date): void;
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

  render(surface: DrawingSize, time: Date): void {
    const view = this.view_;

    if (!view || !surface.drawingBufferWidth || !surface.drawingBufferHeight) {
      return;
    }
    if (this.width_ !== surface.drawingBufferWidth || this.height_ !== surface.drawingBufferHeight) {
      this.width_ = surface.drawingBufferWidth;
      this.height_ = surface.drawingBufferHeight;
      view.resize(this.width_, this.height_);
    }
    view.draw(time);
  }
}
