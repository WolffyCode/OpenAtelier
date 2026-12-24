/** What pressing a conversation's row opens. */
import type { Id, TreeRow } from './types.ts'

/** A conversation to open; one a CLI started is routed through its parent. */
export type OpenTarget = { readonly id: Id; readonly parent?: Id }

/** Resolve a row to the conversation it opens.
 * @param row Current row.
 * @returns The conversation, or undefined for a row that opens none.
 */
export function openTargetOf(row: TreeRow): OpenTarget | undefined {
  if (row.type !== 'node' || !('session' in row.node)) return undefined
  const { session, edge } = row.node
  if (session.kind !== 'ordinary' || !session.can.includes('open')) return undefined
  return { id: session.id, ...(edge?.role === 'agent' ? { parent: edge.parent } : {}) }
}
