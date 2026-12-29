import type { ApiDeclaration, Schema } from '@openatelier/contracts-plugin'

export interface TerminalInfo {
  id: string
  title: string
  cwd: string
  /** The command in progress. Null at the prompt, and for a shell that cannot report it. */
  program: string | null
  /** An ended terminal closes its tab. A failed one keeps it, with the reason on the screen. */
  state: 'running' | 'ended' | 'failed'
  exitCode: number | null
  attention: boolean
  cols: number
  rows: number
  startedAt: string
}

/** Empty values choose the home directory, the configured shell and the automatic title. */
export interface TerminalCreateInput {
  id: string
  cwd: string
  shell: string
  title: string
  cols: number
  rows: number
}

export type TerminalUp =
  | { type: 'text'; text: string }
  /** Legacy mouse reports. Each character stands for one byte. */
  | { type: 'bytes'; bytes: string }
  | { type: 'size'; cols: number; rows: number }
  | { type: 'enter' }
  /** End this viewer's attention without giving up its size ownership. */
  | { type: 'leave' }
  | { type: 'clear' }
  | { type: 'processed'; sequence: number }

export type TerminalDown =
  | { type: 'screen'; sequence: number; cols: number; rows: number; text: string }
  | { type: 'output'; sequence: number; text: string }
  | { type: 'size'; cols: number; rows: number; mine: boolean }

/** Colors a program can ask for. The host answers with them, the screen draws with them. */
export interface TerminalPalette {
  /** The sixteen ANSI colors, normal before bright. */
  indexed: readonly string[]
  foreground: string
  background: string
  cursor: string
}

export interface TerminalColors extends TerminalPalette {
  cursorText: string
  selection: string
  selectionText: string
}

/** The iTerm2 preset, except for a visible bright black. */
export const solarizedDark: TerminalColors = {
  indexed: [
    '#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5',
    '#335e69', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3',
  ],
  background: '#002b36', foreground: '#839496',
  cursor: '#839496', cursorText: '#073642',
  selection: '#073642', selectionText: '#93a1a1',
}

/** Lines a new terminal can scroll back. */
export const terminalHistory = { min: 1000, max: 50_000 }
/** Pixels, shared by the settings page and the zoom keys. */
export const terminalFontSize = { min: 8, max: 32 }

export interface TerminalSettings {
  font: string
  fontSize: number
  theme: 'solarized-dark' | 'app'
  /** Resolved by the page that chose the theme, because the backend does not know the application theme. */
  colors: TerminalColors
  brightenDimText: boolean
  /** Null follows the account. */
  shell: string | null
  history: number
  copyOnSelect: boolean
}

export const terminalDefaults: TerminalSettings = {
  font: 'Monaco', fontSize: 12, theme: 'solarized-dark', colors: solarizedDark,
  brightenDimText: false, shell: null, history: 10_000, copyOnSelect: true,
}

export interface TerminalShells {
  /** Absolute paths. */
  shells: string[]
  default: string
}

const text: Schema = { type: 'string' }
const integer: Schema = { type: 'integer' }
const none: Schema = { type: 'object', properties: {} }
const texts: Schema = { type: 'array', items: text }

function object(properties: Record<string, Schema>, required = Object.keys(properties)): Schema {
  return { type: 'object', properties, required }
}

export const terminalInfo = object({
  id: text, title: text, cwd: text, program: { type: 'string', nullable: true },
  state: { type: 'string', enum: ['running', 'ended', 'failed'] }, exitCode: { type: 'integer', nullable: true },
  attention: { type: 'boolean' }, cols: integer, rows: integer, startedAt: text,
})

function declare<Type extends ApiDeclaration['type']>(
  type: Type, id: string, summary: string, access: 'read' | 'write', input: Schema, output: Schema,
): ApiDeclaration & { type: Type } {
  return { type, id, summary, permission: 'oa:terminal.' + access, input, output }
}

/**
 * Error codes, besides `invalid` for malformed arguments and `offline` for a lost page connection:
 * - `not-found`: no such terminal. It was closed, or its process is gone.
 * - `unavailable`: the terminal process cannot be reached. Try again a little later.
 *
 * A shell that cannot start is not an error. `create` returns it as `failed`.
 */
export const terminalApis = {
  /** Input {@link TerminalCreateInput}, output {@link TerminalInfo}. An existing ID returns the terminal it already names. */
  create: declare('call', 'oa:terminal.create', '开一个终端，编号已存在时返回原来那个', 'write',
    object({ id: text, cwd: text, shell: text, title: text, cols: integer, rows: integer }), terminalInfo),
  /**
   * Every item is the complete roster, a {@link TerminalInfo} array, or null while the terminal process is out of reach.
   * Null says nothing about the terminals. Only a missing ID in an array means that one is gone.
   */
  changes: declare('subscribe', 'oa:terminal.changes', '订阅全部终端的状态', 'read', none, { type: 'array', items: terminalInfo, nullable: true }),
  /**
   * Send {@link TerminalUp}, receive {@link TerminalDown}, beginning with a complete screen.
   * The stream ends without an error once the terminal has ended or was closed elsewhere, and with one in all other cases.
   */
  attach: declare('duplex', 'oa:terminal.attach', '接上一个终端，收画面、送按键', 'write', object({ id: text }), object({
    type: { type: 'string', enum: ['screen', 'output', 'size'] },
    sequence: integer, cols: integer, rows: integer, text, mine: { type: 'boolean' },
  }, ['type'])),
  /** An empty title restores the automatic one. */
  rename: declare('call', 'oa:terminal.rename', '给终端改名，空的恢复自动', 'write', object({ id: text, title: text }), none),
  /** Output {@link TerminalShells}. */
  shells: declare('call', 'oa:terminal.shells', '列出装了哪些 shell', 'read', none, object({ shells: texts, default: text })),
  /** Family names, Monaco first. */
  fonts: declare('call', 'oa:terminal.fonts', '列出装了哪些等宽字体', 'read', none, texts),
}
