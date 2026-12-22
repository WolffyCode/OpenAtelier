/**
 * File icon themes: what a plugin hands in to add one, and the service `ctx.fileIcons`. Types and constants only, so any
 * package can `import type` it.
 * @module @openatelier/ui-brand/client/file-icons
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** The service name of {@link FileIconsService}. */
export const FILE_ICONS_SERVICE = 'fileIcons'

/** The theme the application comes with, always there. */
export const MATERIAL_THEME = 'material'

/**
 * A set of file icons: tables from names to icon ids, and the icons. Names in the tables are lower case, and a name on
 * disk matches whatever its case.
 *
 * A file takes the icon of its whole name, else of its longest listed extension (`test.ts` before `ts`), else
 * {@link file}. A folder takes the icon of its name, else {@link folder} or {@link folderOpen}.
 *
 * A name in {@link fileNames}, {@link folderNames} or {@link folderNamesOpen} may have the folder it is in before it, as in
 * `.github/workflows`; that one goes before the name alone, and counts wherever the application knows the folder.
 */
export interface FileIconTheme {
  /** Unlike every other theme's; the user's choice is remembered by it. */
  readonly id: string
  /** What the choice of themes calls it. */
  readonly label: string
  /** The icon of a file nothing else matches. */
  readonly file: string
  /** The icon of a closed folder no name matches. */
  readonly folder: string
  /** The icon of an open one. */
  readonly folderOpen: string
  readonly fileNames?: Readonly<Record<string, string>>
  /** By extension, without the leading dot; it may have dots inside. */
  readonly fileExtensions?: Readonly<Record<string, string>>
  readonly folderNames?: Readonly<Record<string, string>>
  /** Open folders by name; a folder listed in {@link folderNames} alone keeps that icon when open. */
  readonly folderNamesOpen?: Readonly<Record<string, string>>
  /** Each icon's SVG source by its id. Icons are drawn as images, so scripts in them never run. */
  readonly icons: Readonly<Record<string, string>>
}

/** A theme as the choice of themes lists it. */
export type FileIconThemeName = Pick<FileIconTheme, 'id' | 'label'>

/** `ctx.fileIcons`: the file icon themes. The one in force draws every file and folder icon of the application. */
export interface FileIconsService {
  /**
   * Add a theme.
   * @param theme - its tables and icons.
   * @returns the release. When the theme is in force, Material is again.
   * @throws a `HarnessError` when a theme of that id is there already.
   */
  register(theme: FileIconTheme): () => void
  /** Every theme there is, Material first, then in the order they came. */
  readonly themes: HostObservable<readonly FileIconThemeName[]>
  /** The id of the theme in force: the one chosen last while it is there, else Material. */
  readonly current: HostObservable<string>
  /**
   * Choose a theme, for good.
   * @param id - its id. An id that is not there yet counts once its theme comes.
   */
  choose(id: string): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** File icon themes, provided by `@openatelier/ui-brand`. */
    fileIcons: FileIconsService
  }
}
