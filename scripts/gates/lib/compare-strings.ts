/** Keep machine-generated paths, indexes and rule names in locale-independent UTF-16 order. */
export function compareStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }

  return left < right ? -1 : 1;
}
