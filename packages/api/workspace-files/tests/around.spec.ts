/** The matches a reader sees at first, against the whole tree put in order. */
import { expect, it } from 'vitest'
import { entriesAround } from '../src/around.ts'
import { ListedFiles } from '../src/listed-files.ts'
import { DEFAULT_DIRECTORY_ORDER, entryOrder } from '../src/order.ts'
import type { WorkspaceDirectoryOrder } from '../src/types.ts'

const EACH_WAY = 100
const ORDERS: readonly WorkspaceDirectoryOrder[] = [
  DEFAULT_DIRECTORY_ORDER,
  { by: 'type', isReversed: true, directoriesFirst: false, letterCase: 'upper' },
]

let seed = 7
const random = (below: number): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return Math.floor(seed / 2147483648 * below)
}

function randomFiles(): ListedFiles {
  const files = new ListedFiles()
  const paths = new Set(Array.from({ length: 900 }, (_, at) => {
    const folders = Array.from({ length: random(5) }, () => `${'aBc登'.charAt(random(4))}${random(3)}`)
    return [...folders, `${'xYz录'.charAt(random(4))}${at}.${'tcm'.charAt(random(3))}s`].join('/')
  }))
  for (const path of paths) files.add(path)
  return files
}

/** Every match from the top of the tree to its end. */
function inOrder(files: ListedFiles, entries: readonly number[], order: WorkspaceDirectoryOrder): number[] {
  const compare = entryOrder(order)
  const chosen = new Set(entries)
  const below = (folder: number): number[] => {
    const folders = files.folders.flatMap(({ name, parent }, at) => at > 0 && parent === folder ? [{ entry: -at, name, type: 'directory' as const }] : [])
    const inside = files.names.flatMap((name, at) => files.folderOf[at] === folder ? [{ entry: at, name, type: 'file' as const }] : [])
    return [...folders, ...inside].sort(compare).flatMap(({ entry }) => [
      ...chosen.has(entry) ? [entry] : [], ...entry < 0 ? below(-entry) : [],
    ])
  }
  return below(0)
}

function foldersOver(files: ListedFiles, entry: number): number[] {
  const folder = entry < 0 ? files.folders[-entry]?.parent ?? 0 : files.folderOf[entry] ?? 0
  return folder === 0 ? [] : [-folder, ...foldersOver(files, -folder)]
}

it.each(ORDERS)('are those next to an entry in the tree ordered by $by, and the folders over them', (order) => {
  for (let round = 0; round < 25; round += 1) {
    const files = randomFiles()
    const all = [...files.folders.keys()].slice(1).map(at => -at).concat([...files.names.keys()])
    const entries = all.filter(() => random(3) > 0)
    const ordered = inOrder(files, entries, order)
    const middle = round === 0 ? undefined : ordered[random(ordered.length)]
    const at = middle === undefined ? 0 : ordered.indexOf(middle)
    const next = ordered.slice(Math.max(0, at - EACH_WAY), at + EACH_WAY + (middle === undefined ? 0 : 1))
    const chosen = new Set(entries)
    const expected = new Set([...next, ...next.flatMap(entry => foldersOver(files, entry)).filter(entry => chosen.has(entry))])
    expect(entriesAround(files, entries, middle, order)).toEqual(expected)
  }
})
