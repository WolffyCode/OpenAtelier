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
