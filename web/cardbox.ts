/** The cached box of an overlay whose size changes only when its text
 * does — the Get Info card. Reading offsetWidth every frame forces a
 * synchronous layout whenever anything else wrote styles since the
 * last frame (a pointermove positioning the fish tip, say), so measure
 * only when stale and mark stale on every write that can resize. */
export interface Box { w: number; h: number }

export class CardBox {
  private box: Box = { w: 0, h: 0 };
  private stale = true;

  /** The current box, re-measured through `read` only when stale. */
  get(read: () => Box): Box {
    if (this.stale) {
      this.box = read();
      this.stale = false;
    }
    return this.box;
  }

  /** Mark the box stale: the next get() re-measures it once. */
  invalidate(): void {
    this.stale = true;
  }
}
