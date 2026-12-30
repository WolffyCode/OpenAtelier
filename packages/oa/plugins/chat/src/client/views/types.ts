import type { ReadingPosition } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'

/** Each mount has its own viewport. An absent position follows the bottom. */
export interface ChatViewActions {
  readonly chat?: ChatTabCommands
  onReconnect(): void
  onRead(reading?: ReadingPosition): void
  reading?: ReadingPosition
}
