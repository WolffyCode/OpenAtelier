/**
 * Folders anywhere in the home folder, found by their names. The folders are walked once, nearest first, and kept for the
 * searches of the next minute; a search during the walk is answered from what it has come by.
 * @module
 */
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { FileNameQuery, lettersOf, lowered } from '@deepseek-ai/dsh-util-text-search/file-names'
import type { Suggestion } from '../types.ts'

/** How many are answered. */
const SUGGESTED = 40
/** A walk ends here, so that a home folder of any size costs the same. */
const FOLDERS_AT_MOST = 60_000
const LEVELS_AT_MOST = 9
/** Folders read at once. */
const READ_AT_ONCE = 32
/** How long an answer waits for the walk. */
const WAITS_AT_MOST_MS = 1200
/** How long a finished walk is good for. */
const KEPT_MS = 60_000
/** What programs keep for themselves, and what holds nothing but copies. */
const NOT_ENTERED: ReadonlySet<string> = new Set(['node_modules', 'Library'])
/** A folder the Mac shows as one file, `Notes.app` or `Photos Library.photoslibrary`. */
const BUNDLE = /\.(?:app|bundle|framework|\w+library|xcodeproj|xcworkspace)$/iu

interface KnownFolder {
  readonly name: string
  readonly lower: string
  readonly letters: number
  readonly path: string
  readonly level: number
}

function isEntered(name: string): boolean {
  return !name.startsWith('.') && !NOT_ENTERED.has(name) && !BUNDLE.test(name)
}

async function foldersIn(folder: string): Promise<readonly string[]> {
  // What may not be read or went meanwhile has no folders to offer.
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isDirectory() && isEntered(entry.name)).map(entry => entry.name)
}

/** One walk through the folders. */
class Walk {
  readonly folders: KnownFolder[] = []
  readonly finished: Promise<void>
  finishedAt: number | undefined

  constructor(home: string, private readonly isWanted: () => boolean) {
    this.finished = this.run(home).then(() => { this.finishedAt = Date.now() })
  }

  private async run(home: string): Promise<void> {
    let level: readonly string[] = [home]
    for (let depth = 1; depth <= LEVELS_AT_MOST && level.length > 0; depth += 1) {
      const next: string[] = []
      for (let at = 0; at < level.length; at += READ_AT_ONCE) {
        if (!this.isWanted() || this.folders.length >= FOLDERS_AT_MOST) return
        const read = level.slice(at, at + READ_AT_ONCE)
        const names = await Promise.all(read.map(foldersIn))
        for (const [index, folder] of read.entries()) {
          for (const name of names[index] ?? []) {
            const [path, lower] = [join(folder, name), lowered(name)]
            this.folders.push({ name, lower, letters: lettersOf(lower), path, level: depth })
            next.push(path)
          }
        }
      }
      level = next
    }
  }
}

/** Finds folders by name. */
export class FolderFinder {
  private walk: Walk | undefined
  private isDisposed = false

  /** @param home - the folder looked through. */
  constructor(private readonly home: string) {}

  /** Stop walking. */
  dispose(): void {
    this.isDisposed = true
    this.walk = undefined
  }

  /**
   * Find folders whose names are like what was typed: a run of the name, the beginnings of its words, or the pinyin first
   * letters of Chinese.
   * @param typed - what was typed.
   * @returns the best first; those nearer the home folder first among equals.
   */
  async find(typed: string): Promise<readonly Suggestion[]> {
    if (typed.trim() === '') return []
    const walk = this.currentWalk()
    if (walk.finishedAt === undefined) await this.waitFor(walk)
    const query = new FileNameQuery(typed)
    const inAnyFolder = query.inFolder('')
    const found: { readonly folder: KnownFolder; readonly score: number }[] = []
    for (const folder of walk.folders) {
      if (!query.mayFind(folder.letters)) continue
      const score = inAnyFolder.score(folder.name, folder.lower)
      if (score !== undefined) found.push({ folder, score: score - folder.level })
    }
    return found.toSorted((first, second) => second.score - first.score).slice(0, SUGGESTED).map(({ folder }) => ({
      name: basename(folder.path),
      path: folder.path,
      hits: inAnyFolder.ranges(folder.name, folder.lower)
        .flatMap(([start, end]) => Array.from({ length: end - start }, (_each, index) => start + index)),
    }))
  }

  private currentWalk(): Walk {
    const last = this.walk
    const isStale = last?.finishedAt !== undefined && Date.now() - last.finishedAt > KEPT_MS
    if (last !== undefined && !isStale) return last
    const walk = new Walk(this.home, () => !this.isDisposed)
    this.walk = walk
    return walk
  }

  private async waitFor(walk: Walk): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const enough = new Promise<void>((resolve) => { timer = setTimeout(resolve, WAITS_AT_MOST_MS) })
    await Promise.race([walk.finished, enough])
    clearTimeout(timer)
  }
}
