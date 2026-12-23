/**
 * The Finder's sidebar on a Mac: the user's favorites in their order, which special locations are shown, and the tags. The
 * file it is kept in needs full disk access; the system's shared list service gives the same without asking the user for
 * anything. Apple has deprecated that service, so whoever asks must do without an answer. Nothing is changed.
 * @module
 */
import { z } from 'zod'
import type { RunScript } from '@openatelier/component-files/host/mac-script'

/** Resolving a bookmark shows no dialog and mounts no disk: the second and third bit. */
const SIDEBAR_SCRIPT = `
ObjC.import('AppKit')
ObjC.import('CoreServices')
function itemsOf(name) {
  const list = $.LSSharedFileListCreate($(), $(name), $())
  if (list.isNil()) return []
  const snapshot = $.LSSharedFileListCopySnapshot(list, null)
  if (snapshot.isNil()) return []
  const items = []
  for (let index = 0; index < Number(snapshot.count); index += 1) items.push(snapshot.objectAtIndex(index))
  return items
}
function run() {
  ObjC.bindFunction('LSSharedFileListCreate', ['id', ['id', 'id', 'id']])
  ObjC.bindFunction('LSSharedFileListCopySnapshot', ['id', ['id', 'void *']])
  ObjC.bindFunction('LSSharedFileListItemCopyDisplayName', ['id', ['id']])
  ObjC.bindFunction('LSSharedFileListItemCopyResolvedURL', ['id', ['id', 'unsigned int', 'void *']])
  ObjC.bindFunction('LSSharedFileListItemCopyProperty', ['id', ['id', 'id']])
  const favorites = []
  for (const item of itemsOf('com.apple.LSSharedFileList.FavoriteItems')) {
    const url = $.LSSharedFileListItemCopyResolvedURL(item, 6, null)
    if (url.isNil() || ObjC.unwrap(url.scheme) !== 'file') continue
    const name = $.LSSharedFileListItemCopyDisplayName(item)
    favorites.push({ name: name.isNil() ? '' : ObjC.unwrap(name), path: ObjC.unwrap(url.path) })
  }
  const specials = []
  for (const item of itemsOf('com.apple.LSSharedFileList.FavoriteVolumes')) {
    const id = $.LSSharedFileListItemCopyProperty(item, $('com.apple.LSSharedFileList.SpecialItemIdentifier'))
    if (!id.isNil()) specials.push(String(ObjC.unwrap(id)).split('.').pop())
  }
  const labels = ObjC.deepUnwrap($.NSWorkspace.sharedWorkspace.fileLabels) || []
  const finder = $.NSUserDefaults.alloc.initWithSuiteName('com.apple.finder')
  const names = ObjC.deepUnwrap(finder.arrayForKey('FavoriteTagNames')) || []
  const tags = names.filter(name => typeof name === 'string' && name !== '')
    .map(name => ({ name, label: Math.max(0, labels.indexOf(name)) }))
  return JSON.stringify({ favorites, specials, tags })
}
`

const sidebarSchema = z.object({
  favorites: z.array(z.object({ name: z.string(), path: z.string().min(1) })),
  specials: z.array(z.string()),
  tags: z.array(z.object({ name: z.string().min(1), label: z.number().int().min(0) })),
})

/** The sidebar: a favorite may be gone from the disk, and `label` is the number of the system's color, 0 for none. */
export type FinderSidebar = z.output<typeof sidebarSchema>

/**
 * Read what the script printed.
 * @param printed - its output.
 * @returns the sidebar; undefined when it is anything else.
 */
export function sidebarIn(printed: string): FinderSidebar | undefined {
  try {
    return sidebarSchema.parse(JSON.parse(printed))
  } catch (error) {
    // The service is gone or says something else: the picker has its own list of folders for that.
    void error
    return undefined
  }
}

/**
 * Ask the system for the Finder's sidebar.
 * @param runScript - the Mac's script runner.
 * @returns the sidebar; undefined when the system does not tell.
 */
export async function readFinderSidebar(runScript: RunScript): Promise<FinderSidebar | undefined> {
  return sidebarIn((await runScript(SIDEBAR_SCRIPT, [])).printed)
}
