/** Stand-in for the dots manager: `setPosition` writes to the given array, as the real one does. */
export const dotsDouble = <T extends { positionData: Float32Array | null }>(dots: T) => ({
  ...dots,
  setPosition: (id: number, x: number, y: number, z: number): boolean => {
    if (!dots.positionData || id * 3 + 2 >= dots.positionData.length) {
      return false;
    }
    dots.positionData.set([x, y, z], id * 3);

    return true;
  },
});
