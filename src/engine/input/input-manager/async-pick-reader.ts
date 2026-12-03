/**
 * Non-blocking read-back of the GPU picking framebuffer for hover picks.
 *
 * A synchronous `gl.readPixels` waits for the GPU to finish every queued command
 * (about 0.7 ms on desktop per hover pick). This reader instead copies the pick box
 * into a PIXEL_PACK_BUFFER, drops a fence behind it and polls the fence with a zero
 * timeout on later frames; the bytes are fetched with `getBufferSubData` only once
 * the fence has signalled, so neither call stalls.
 *
 * At most one read is in flight. The pixel-pack buffer is created lazily and kept
 * for reuse; context loss drops it (and the fence) and the next read recreates it.
 */

/** The outcome of polling an in-flight read. */
export type AsyncPickPollResult = 'idle' | 'pending' | 'ready' | 'failed' | 'lost';

export class AsyncPickReader<TMeta = unknown> {
  private gl_: WebGL2RenderingContext | null = null;
  private pbo_: WebGLBuffer | null = null;
  private pboByteLength_ = 0;
  private sync_: WebGLSync | null = null;
  private byteLength_ = 0;
  private meta_: TMeta | null = null;

  /** True while a read has been issued and its result not yet collected. */
  get isPending(): boolean {
    return this.sync_ !== null;
  }

  /** Caller data attached to the read in flight (the pick box, the issue frame), or null. */
  get pendingMeta(): TMeta | null {
    return this.meta_;
  }

  /** True when the context exposes the WebGL2 calls this reader needs. */
  static isSupported(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined): gl is WebGL2RenderingContext {
    if (!gl) {
      return false;
    }
    const gl2 = gl as Partial<WebGL2RenderingContext>;

    return (
      typeof gl2.fenceSync === 'function' && typeof gl2.clientWaitSync === 'function' && typeof gl2.getBufferSubData === 'function' && typeof gl2.PIXEL_PACK_BUFFER === 'number'
    );
  }

  /**
   * Issues an RGBA/UNSIGNED_BYTE read of a square box of `framebuffer` into the pixel-pack buffer.
   * @returns false when nothing was issued (a read is already pending, no WebGL2, context lost,
   *   fence creation failed or a GL call threw); the caller should use a synchronous read instead.
   */
  start(gl: WebGL2RenderingContext, framebuffer: WebGLFramebuffer | null, x0: number, y0: number, size: number, meta: TMeta): boolean {
    if (this.isPending || !AsyncPickReader.isSupported(gl) || gl.isContextLost()) {
      return false;
    }
    if (this.gl_ !== gl) {
      this.reset();
      this.gl_ = gl;
    }
    const byteLength = size * size * 4;

    try {
      if (!this.pbo_ || this.pboByteLength_ < byteLength) {
        if (this.pbo_) {
          gl.deleteBuffer(this.pbo_);
        }
        this.pbo_ = gl.createBuffer();
        if (!this.pbo_) {
          return false;
        }
        this.pboByteLength_ = byteLength;
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo_);
      // Orphan the storage before every read. Reusing it as-is makes the d3d11 driver log
      // "READ-usage buffer was written, then fenced, but written again before being read back"
      // once per read (hundreds per session, then "too many errors"), even though the previous
      // result was fetched with getBufferSubData. A fresh bufferData also never stalls on the old contents.
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.pboByteLength_, gl.STREAM_READ);

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.readPixels(x0, y0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

      if (!sync) {
        return false;
      }
      // Without a flush the fence may sit in the command buffer and never signal
      gl.flush();
      this.sync_ = sync;
      this.byteLength_ = byteLength;
      this.meta_ = meta;

      return true;
    } catch {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      return false;
    }
  }

  /**
   * Checks the fence without waiting. On 'ready' the pixels have been copied into `dst`
   * and the read is no longer pending; 'failed' and 'lost' also end the read.
   */
  poll(gl: WebGL2RenderingContext, dst: Uint8Array): AsyncPickPollResult {
    const sync = this.sync_;

    if (!sync) {
      return 'idle';
    }
    if (gl !== this.gl_ || gl.isContextLost()) {
      this.reset();

      return 'lost';
    }

    try {
      const status = gl.clientWaitSync(sync, 0, 0);

      if (status === gl.TIMEOUT_EXPIRED) {
        return 'pending';
      }
      this.endRead_(gl);
      if (status === gl.WAIT_FAILED) {
        return 'failed';
      }

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo_);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, dst, 0, Math.min(this.byteLength_, dst.byteLength));
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      return 'ready';
    } catch {
      this.endRead_(gl);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      return 'failed';
    }
  }

  /**
   * Abandons the read in flight (deletes its fence) and keeps the pixel-pack buffer for the
   * next read. Used when the fence is taking too long or the framebuffer changed size.
   */
  cancel(gl: WebGL2RenderingContext): void {
    if (gl !== this.gl_) {
      this.sync_ = null;
      this.meta_ = null;

      return;
    }
    try {
      this.endRead_(gl);
    } catch {
      this.sync_ = null;
      this.meta_ = null;
    }
  }

  /**
   * Forgets the fence, the pending read and the pixel-pack buffer without touching GL.
   * Used on context loss, where every GL object is already gone.
   */
  reset(): void {
    this.sync_ = null;
    this.meta_ = null;
    this.pbo_ = null;
    this.pboByteLength_ = 0;
    this.gl_ = null;
  }

  private endRead_(gl: WebGL2RenderingContext): void {
    if (this.sync_) {
      gl.deleteSync(this.sync_);
    }
    this.sync_ = null;
    this.meta_ = null;
  }
}
