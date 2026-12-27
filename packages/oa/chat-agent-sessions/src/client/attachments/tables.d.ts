/** The table plugin ships without declarations. */
declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from 'turndown'

  /** Registers the GFM table rules on a converter. */
  export const tables: TurndownService.Plugin
}
