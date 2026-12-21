/**
 * Finding a name's icon in a theme, and the image of an icon.
 * @module
 */
import type { FileIconRequest, FindFileIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FileIconTheme } from './contract.ts'

/** The tables of a theme, for names that may equal a key of every object, like `constructor`. */
interface IconTables {
  readonly fileNames: ReadonlyMap<string, string>
  readonly fileExtensions: ReadonlyMap<string, string>
  readonly folderNames: ReadonlyMap<string, string>
  readonly folderNamesOpen: ReadonlyMap<string, string>
}

function tableOf(record: Readonly<Record<string, string>> | undefined): ReadonlyMap<string, string> {
  return new Map(Object.entries(record ?? {}))
}

function iconOfFile(name: string, theme: FileIconTheme, tables: IconTables): string {
  const byName = tables.fileNames.get(name)
  if (byName !== undefined) return byName
  // From the longest extension to the shortest: `a.test.ts` asks for `test.ts`, then `ts`.
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const byExtension = tables.fileExtensions.get(name.slice(dot + 1))
    if (byExtension !== undefined) return byExtension
  }
  return theme.file
}

function iconOfFolder(name: string, isOpen: boolean, theme: FileIconTheme, tables: IconTables): string {
  const closed = tables.folderNames.get(name)
  if (!isOpen) return closed ?? theme.folder
  return tables.folderNamesOpen.get(name) ?? closed ?? theme.folderOpen
}

/**
 * The finder of one theme. An icon's image is made when it is first asked for, and kept.
 * @param theme - the theme.
 * @returns the finder; it finds nothing for an icon the theme names and does not have.
 */
export function finderOf(theme: FileIconTheme): FindFileIcon {
  const tables: IconTables = {
    fileNames: tableOf(theme.fileNames),
    fileExtensions: tableOf(theme.fileExtensions),
    folderNames: tableOf(theme.folderNames),
    folderNamesOpen: tableOf(theme.folderNamesOpen),
  }
  const icons = tableOf(theme.icons)
  const images = new Map<string, string | undefined>()
  const imageOf = (icon: string): string | undefined => {
    if (images.has(icon)) return images.get(icon)
    const source = icons.get(icon)
    const image = source === undefined ? undefined : `data:image/svg+xml,${encodeURIComponent(source)}`
    images.set(icon, image)
    return image
  }
  return ({ name, isFolder, isOpen }: FileIconRequest) => {
    const key = name.toLowerCase()
    return imageOf(isFolder ? iconOfFolder(key, isOpen, theme, tables) : iconOfFile(key, theme, tables))
  }
}
