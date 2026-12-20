/** Invariants for indexes compiled together from the same snapshot. */

/** Require an entry already scheduled by this traversal.
 * @param entry The value indexed by a known key.
 * @returns The indexed value.
 */
export function required<T>(entry: T | undefined): T {
  if (entry === undefined) {
    throw /* plain-error: Missing index entries indicate a traversal defect. */ new Error('Missing conversation tree entry')
  }
  return entry
}
