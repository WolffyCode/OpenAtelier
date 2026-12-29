/** Pixels. A tab can be zoomed between the two ends. */
export const fontSizes = { default: 12, min: 8, max: 32 }

/**
 * What a terminal tab remembers in its canvas record. The tab id is the terminal id, and a name given by the user
 * is the tab's own. An absent field follows the default, so later changes to a default still reach the tab.
 */
export interface TerminalTabState {
  /** Absolute directory of the last shell. Absent: the home directory. */
  cwd?: string
  /** Absolute path of the shell to start. Absent: the shell of the account. */
  shell?: string
  /** Size set in this tab alone. Absent: the default size. */
  fontSize?: number
}

const isAbsolutePath = (value: unknown): value is string => typeof value === 'string' && value.startsWith('/')

function isFontSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= fontSizes.min && value <= fontSizes.max
}

/**
 * Read a record that a plug-in, another version or a damaged file may have written.
 * @param stored - The `state` of the tab record.
 * @returns The usable fields. A bad field is dropped alone; the tab always opens.
 */
export function readTabState(stored: unknown): TerminalTabState {
  if (typeof stored !== 'object' || stored === null) return {}
  const { cwd, shell, fontSize } = stored as Record<keyof TerminalTabState, unknown>
  return {
    ...(isAbsolutePath(cwd) && { cwd }),
    ...(isAbsolutePath(shell) && { shell }),
    ...(isFontSize(fontSize) && { fontSize }),
  }
}
