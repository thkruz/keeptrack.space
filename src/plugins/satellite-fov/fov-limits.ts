/*
 * Limits shared by the create and edit forms of the open-source and Pro satellite FOV plugins.
 * The cone and frustum meshes treat their angles as half-angles (through `tan`), so 90 degrees
 * and above cannot be drawn.
 */
export const isValidFovHalfAngle = (degrees: number): boolean => degrees > 0 && degrees < 90;

/** A color channel or opacity. NaN fails both comparisons. */
export const isValidColorComponent = (value: number): boolean => value >= 0 && value <= 1;
