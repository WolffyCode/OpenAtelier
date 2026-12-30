import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatRow } from '../rows.ts'

export interface RowContext {
  readonly serverId?: string
  readonly actions: ChatTabCommands | undefined
}

export interface RowView {
  readonly node: HTMLElement
  update(row: ChatRow): void
  /** The record as it came, because its own drawing failed. */
  readonly isFallback?: true
}
