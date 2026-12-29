import type { Json } from '@openatelier/contracts-plugin'

/** A tab is a view of a target. Its identity survives a change of card or position. */
export interface TabRecord {
  id: string
  kind: `oa:${string}`
  state?: Json
  name?: string
  target?: { instanceId: string; workspaceId: string; agentId: string } | undefined
  draft?: string | undefined
  provider?: string | undefined
  pendingMessageId?: string | undefined
  scroll?: number | undefined
  links?: Record<string, LinkRule>
  hostId?: string
  projectDir?: string
}

/** Links belong to a source tab and are indexed by its declared opening action. */
export type LinkRule =
  | { choice: 'new' }
  | { choice: 'pin'; group: string }
  | { choice: 'existing'; cardId: string }

export interface OpenTabs {
  revision: number
  tabs: readonly TabRecord[]
}

type Board = { canvas: { cards: readonly { tabs: readonly TabRecord[] }[] } }

/** Hidden boards still own their tabs; undo history does not. */
export function openTabs(doc: { boards: readonly Board[] }): TabRecord[] {
  return doc.boards.flatMap(({ canvas }) => canvas.cards.flatMap(card => card.tabs))
}
