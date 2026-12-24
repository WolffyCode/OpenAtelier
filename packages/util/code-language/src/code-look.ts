/**
 * How code is drawn: the code themes there are, whether lines carry numbers and whether long ones wrap. The settings
 * schema of the Host and the Client highlighter share this one list.
 * @module
 */

/** The code themes a user can pick, in the order they are offered; ids are those the highlighter loads them by. */
export const CODE_THEMES = [
  { id: 'one-dark-pro-flat', name: 'One Dark Pro Flat' },
  { id: 'github-dark', name: 'GitHub Dark' },
  { id: 'vitesse-dark', name: 'Vitesse Dark' },
  { id: 'min-dark', name: 'Minimal Dark' },
  { id: 'github-dark-high-contrast', name: 'GitHub HC Dark' },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha' },
] as const

/** The id of one code theme. */
export type CodeThemeId = typeof CODE_THEMES[number]['id']

/** How code is drawn in one place. */
export interface CodeLook {
  /** The code theme. */
  readonly theme: CodeThemeId
  /** Whether lines of code and of changes carry their number. */
  readonly lineNumbers: boolean
  /** Whether long lines wrap until the reader switches that one block. */
  readonly wrap: boolean
}

/** How code is drawn where nobody chose otherwise. */
export const DEFAULT_CODE_LOOK: CodeLook = Object.freeze({ theme: 'one-dark-pro-flat', lineNumbers: true, wrap: false })
