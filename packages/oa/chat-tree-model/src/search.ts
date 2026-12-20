/** Match names in display coordinates. Keep offsets in the original UTF-16 text. */
import type { HitRange } from './types.ts'

/** Return non-overlapping display ranges without changing UTF-16 offsets.
 * @param title Displayed name.
 * @param query Trimmed search text.
 * @returns Case-insensitive, consecutive matches.
 */
export function highlight(title: string | null, query: string): HitRange[] {
  if (!title || !query) return []
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hits: HitRange[] = []
  for (const match of title.matchAll(new RegExp(literal, 'giu'))) {
    hits.push([match.index, match.index + match[0].length])
  }
  return hits
}
