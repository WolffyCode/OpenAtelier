/** Match names in display coordinates. Keep offsets in the original UTF-16 text. */
import type { HitRange } from './types.ts'

/** Return the first display range without changing UTF-16 offsets.
 * @param title Displayed name.
 * @param query Trimmed search text.
 * @returns First consecutive match, ignoring case.
 */
export function highlight(title: string | null, query: string): HitRange[] {
  if (!title || !query) return []
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(literal, 'iu').exec(title)
  return match ? [[match.index, match.index + match[0].length]] : []
}
