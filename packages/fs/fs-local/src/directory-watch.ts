/**
 * Watching directories through the system's own directory watch. On a Mac all of a process's watches share one stream of
 * events, which the system library makes anew whenever a watch begins or ends, and what happens meanwhile is never told.
 * So after each beginning and end every directory watched meanwhile is looked at once, and one that changed unseen is told
 * of. A whole tree is too much to look at, so its observer is told that anything may have changed.
 * Ending a watch there also holds up everything else the process does until the new stream is made.
 */
import { statSync, watch, type FSWatcher } from 'node:fs'
import { sep } from 'node:path'
import { FsError, type FsTreeObserver } from '@deepseek-ai/dsh-fs'

/** By then the new stream of events is in place. */
const LOOK_AFTER_MS = 100
/** While watches go on beginning and ending, those in place are looked at this often all the same. */
const LOOK_AT_LEAST_EVERY_MS = 500
/** Whoever lets a directory go often asks for another right away, which is answered first. */
const END_AFTER_MS = 1000
/** Between two watches that end, others have their turn. */
const NEXT_END_AFTER_MS = 50

/** One watched directory, or tree. */
interface Watched {
  /** Tell of a change nobody was told of yet. */
  readonly look: () => void
}

const watched = new Set<Watched>()
/** Those that may have missed something since they were looked at. */
const unsure = new Set<Watched>()
/** The look that is due, and by when it is at the latest. */
let looking: { readonly timer: ReturnType<typeof setTimeout>; readonly latest: number } | undefined

function look(): void {
  looking = undefined
  const due = [...unsure]
  unsure.clear()
  for (const each of due) each.look()
}

/** A watch of this process began or ended: have every directory watched now looked at. */
export function lookSoon(): void {
  for (const each of watched) unsure.add(each)
  const now = performance.now()
  const latest = looking?.latest ?? now + LOOK_AT_LEAST_EVERY_MS
  clearTimeout(looking?.timer)
  const isPutOffLongEnough = now >= latest
  // The stream made just now may not be in place yet, so what is looked at here is looked at again.
  if (isPutOffLongEnough) {
    look()
    for (const each of watched) unsure.add(each)
  }
  looking = { timer: setTimeout(look, LOOK_AFTER_MS).unref(), latest: isPutOffLongEnough ? now + LOOK_AT_LEAST_EVERY_MS : latest }
}

/** Watches nobody listens to any more, which the system still has. */
const ending: FSWatcher[] = []
let endingNext: ReturnType<typeof setTimeout> | undefined

function endNext(): void {
  ending.shift()?.close()
  lookSoon()
  endingNext = ending.length === 0 ? undefined : setTimeout(endNext, NEXT_END_AFTER_MS).unref()
}

/** Only a Mac makes others wait for the end of a watch; Windows keeps a watched directory from being removed. */
const ENDS_LATER = process.platform === 'darwin'

/** Hear nothing more from a watch, and end it. */
function letGo(own: Watched, watcher: FSWatcher): void {
  watched.delete(own)
  unsure.delete(own)
  watcher.removeAllListeners()
  // Until it ends, the directory may go; nobody is left to be told.
  watcher.on('error', () => {})
  ending.push(watcher)
  if (ENDS_LATER) endingNext ??= setTimeout(endNext, END_AFTER_MS).unref()
  else endNext()
}

/** When a directory's children last changed; undefined once it is gone, or out of this user's reach. */
function changeTime(directory: string): bigint | undefined {
  try {
    return statSync(directory, { bigint: true }).mtimeNs
  } catch (error) {
    // Whoever hears of the change reads the directory, and learns there why it cannot.
    void error
    return undefined
  }
}

/**
 * Watch a directory's direct children. The watch is in place at once, however many children there are, where a watch of
 * every child takes a second for ten thousand of them.
 * @param directory - the directory's real path.
 * @param changed - called after each change, or with why watching ended.
 * @returns the way to stop.
 */
export function watchDirectory(directory: string, changed: (error?: Error) => void): () => void {
  let known = changeTime(directory)
  const watcher = watch(directory, { persistent: false }, () => {
    // Taken before the news, so that whatever comes after it is news again.
    known = changeTime(directory)
    changed()
  })
  watcher.on('error', changed)
  const own: Watched = {
    look: () => {
      const now = changeTime(directory)
      if (now === known) return
      known = now
      changed()
    },
  }
  watched.add(own)
  lookSoon()
  return () => {
    letGo(own, watcher)
  }
}

/** Where the system tells of a whole tree by one watch. On Linux Node watches each directory in it, one by one. */
const WATCHES_TREES = process.platform === 'darwin' || process.platform === 'win32'

/**
 * Watch everything below a directory by one watch of the system's.
 * @param directory - the directory's real path.
 * @param observer - hears of the changes, and that anything may have changed after another watch of the process began or
 *   ended.
 * @returns the way to stop.
 * @throws FsError where the system has no such watch.
 */
export function watchDirectoryTree(directory: string, observer: FsTreeObserver): () => void {
  if (!WATCHES_TREES) throw new FsError('This system has no watch for a whole directory tree.', 'FS_IO_ERROR')
  const watcher = watch(directory, { persistent: false, recursive: true }, (_event, path) => {
    observer.changed(path === null ? undefined : path.split(sep).join('/'))
  })
  watcher.on('error', (error) => { observer.failed(error) })
  const own: Watched = { look: () => { observer.changed(undefined) } }
  // Its own beginning is no news to it: whoever watches a tree looks at it from then on.
  lookSoon()
  watched.add(own)
  return () => {
    letGo(own, watcher)
  }
}
