export interface TerminalInfo {
  id: string
  title: string
  cwd: string
  program: string | null
  state: 'running' | 'ended' | 'failed'
  exitCode: number | null
  attention: boolean
  activity: 'idle' | 'busy' | 'unknown'
  jobs: number
  cols: number
  rows: number
  startedAt: string
}

export type TerminalUp =
  | { type: 'text'; text: string }
  | { type: 'bytes'; bytes: string }
  | { type: 'size'; cols: number; rows: number }
  | { type: 'enter' }
  // End this viewer's attention without giving up its size ownership.
  | { type: 'leave' }
  | { type: 'clear' }
  | { type: 'processed'; sequence: number }

export type TerminalDown =
  | { type: 'screen'; sequence: number; cols: number; rows: number; text: string }
  | { type: 'output'; sequence: number; text: string }
  | { type: 'size'; cols: number; rows: number; mine: boolean }

export interface Palette {
  indexed: readonly string[]
  foreground: string
  background: string
  cursor: string
}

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
}

export type TerminalCommand =
  // A null tab list means the layout is unknown, not that every tab was closed.
  | { type: 'hello'; token: string; protocol: number; tabs: string[] | null; palette: Palette }
  | { type: 'tabs'; tabs: string[] | null }
  | { type: 'palette'; palette: Palette }
  // Full means 64 live terminals across all hosts. Render the reason without spawning a shell.
  | { type: 'create'; options: TerminalCreate; full: boolean }
  | { type: 'attach'; id: string }
  // Successful inputs have no reply; failures use the request sequence.
  | { type: 'input'; stream: number; message: TerminalUp }
  | { type: 'detach'; stream: number }
  | { type: 'insert'; id: string; text: string; timeoutMs: number }
  | { type: 'rename'; id: string; title: string }
  | { type: 'close'; id: string }

/** The attach request's sequence number identifies the stream for its entire lifetime. */
export type TerminalRequest = { seq: number; command: TerminalCommand }

export type TerminalReply =
  | { type: 'result'; seq: number; value?: TerminalInfo | boolean }
  | { type: 'error'; seq: number; message: string }
  // Hidden IDs are waiting out the eight-second undo period and are excluded from items.
  | { type: 'roster'; items: TerminalInfo[]; hidden: string[] }
  | { type: 'frame'; stream: number; message: TerminalDown }
  | { type: 'end'; stream: number; error?: string }
