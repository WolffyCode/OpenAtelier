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
  | { type: 'clear' }
  | { type: 'processed'; sequence: number }

export type TerminalDown =
  | { type: 'screen'; sequence: number; cols: number; rows: number; text: string }
  | { type: 'output'; sequence: number; text: string }
  | { type: 'size'; cols: number; rows: number; mine: boolean }

export const terminalProtocol = 1

export interface TerminalCreate {
  id: string
  cwd: string
  shell: string
  title: string
  cols: number
  rows: number
}

export type TerminalCommand =
  | { type: 'hello'; token: string; protocol: number; tabs: string[] | null }
  | { type: 'tabs'; tabs: string[] | null }
  | { type: 'create'; options: TerminalCreate; full: boolean }
  | { type: 'attach'; id: string }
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
  | { type: 'roster'; items: TerminalInfo[]; hidden: string[] }
  | { type: 'frame'; stream: number; message: TerminalDown }
  | { type: 'end'; stream: number }
