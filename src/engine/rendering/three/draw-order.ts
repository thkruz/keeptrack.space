/** Counts the draws of a frame, so that layers in the same scene keep the order in which they were asked for. */
export class DrawOrder {
  private last_ = 0;

  get isEmpty(): boolean {
    return this.last_ === 0;
  }

  next(): number {
    return ++this.last_;
  }

  isLast(order: number): boolean {
    return order === this.last_;
  }

  reset(): void {
    this.last_ = 0;
  }
}
