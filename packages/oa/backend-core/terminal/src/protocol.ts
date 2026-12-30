import type { TerminalDown, TerminalInfo, TerminalPalette, TerminalUp } from '@openatelier/contracts-backend'

/** A wire change must keep the immediately preceding protocol usable by existing sessions. */
export const terminalProtocol = 1

export interface TerminalCreate {
  id: string
  cwd: string
  shell: string
  title: string
  cols: number
  rows: number
  history: number
  notice: string | null
  /** Of the shell, not of the terminal process, which must not wait for a login. */
  env: Record<string, string>
}

export type TerminalCommand =
  // A null tab list means the layout is unknown, not that every tab was closed.
  | { type: 'hello'; token: string; protocol: number; tabs: string[] | null; palette: TerminalPalette }
  | { type: 'tabs'; tabs: string[] | null }
  // Full means 64 live terminals across all hosts. Render the reason without spawning a shell.
  | { type: 'create'; options: TerminalCreate; full: boolean }
  | { type: 'attach'; id: string }
  // Successful inputs have no reply; failures use the request sequence.
  | { type: 'input'; stream: number; message: TerminalUp }
  | { type: 'detach'; stream: number }
  | { type: 'rename'; id: string; title: string }

/** The attach request's sequence number identifies the stream for its entire lifetime. */
export type TerminalRequest = { seq: number; command: TerminalCommand }

export type TerminalReply =
  | { type: 'result'; seq: number; value?: TerminalInfo }
  | { type: 'error'; seq: number; message: string }
  // Hidden IDs are waiting out the eight-second undo period and are excluded from items.
  | { type: 'roster'; items: TerminalInfo[]; hidden: string[] }
  // Once per new shell, independently of the create reply and any subsequent changes of directory.
  | { type: 'opened'; cwd: string }
  | { type: 'frame'; stream: number; message: TerminalDown }
  | { type: 'end'; stream: number; error?: string }
