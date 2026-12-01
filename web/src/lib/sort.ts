/** Orders two strings by UTF-16 code unit: the same order as `Array.prototype.sort()` without a
 *  compare function, but written out so the intent (a stable key, not a locale order) is explicit. */
export function byCodeUnit(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
