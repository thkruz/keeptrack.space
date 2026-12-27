/**
 * Remembers what changed in the dots, for the three.js renderer. The engine's own renderer writes single dots straight
 * into its GPU buffers, and some of those colors (hovered, selected) are in no array.
 */
export class DotEditLog {
  private colorVersion_ = 0;
  private statusVersion_ = 0;
  private editVersion_ = 0;
  private readonly colors_ = new Map<number, ArrayLike<number>>();

  /** Goes up when all colors and pick flags were replaced */
  get colorVersion(): number {
    return this.colorVersion_;
  }

  /** Goes up when the status or pick flag of any dot changed */
  get statusVersion(): number {
    return this.statusVersion_;
  }

  /** Goes up with every change in {@link colors} */
  get editVersion(): number {
    return this.editVersion_;
  }

  /** Colors of single dots, set since all colors were replaced */
  get colors(): ReadonlyMap<number, ArrayLike<number>> {
    return this.colors_;
  }

  onColorsReplaced(): void {
    this.colorVersion_++;
    this.colors_.clear();
  }

  onStatusChanged(): void {
    this.statusVersion_++;
  }

  onColorChanged(id: number, color: ArrayLike<number>): void {
    this.editVersion_++;
    this.colors_.set(id, [color[0], color[1], color[2], color[3]]);
  }
}
