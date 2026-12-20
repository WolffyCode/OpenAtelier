/** Match names in display coordinates. IDs only match consecutive characters. */
import type { HitRange } from './types.ts'

/** Return non-overlapping display ranges without changing UTF-16 offsets.
 * @param title Displayed name.
 * @param query Trimmed search text.
 * @returns Exact spans, falling back to ordered characters.
 */
export function highlight(title: string | null, query: string): HitRange[] {
  if (!title || !query) return []
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hits: HitRange[] = []
  for (const match of title.matchAll(new RegExp(literal, 'giu'))) {
    hits.push([match.index, match.index + match[0].length])
  }
  if (hits.length) return hits
  const wanted = [...query.toLowerCase()]
  let offset = 0
  let cursor = 0
  for (const character of title) {
    const end = offset + character.length
    if (character.toLowerCase() === wanted[cursor]) {
      const last = hits.at(-1)
      if (last?.[1] === offset) hits[hits.length - 1] = [last[0], end]
      else hits.push([offset, end])
      cursor++
      if (cursor === wanted.length) return hits
    }
    offset = end
  }
  return []
}
