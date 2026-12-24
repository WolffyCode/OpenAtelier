/** Tells when something changes in the folders of plugins that are being made. @module */
import { watch } from 'node:fs'
import { sep } from 'node:path'

/** A tool that builds writes many files in a row; they count as one change once it pauses this long. */
const QUIET_MS = 300
/** Changes in here are not the plugin's own. */
const IGNORED_FOLDERS: ReadonlySet<string> = new Set(['node_modules', '.git'])

interface Watched {
  readonly folder: string
  readonly stop: () => void
}

/** The folders watched, by plugin. */
export class FolderWatch {
  private readonly watched = new Map<string, Watched>()

  /**
   * @param changed - told the plugin whose folder changed.
   * @param log - told when a folder cannot be watched; the plugin then runs without being followed.
   */
  constructor(private readonly changed: (id: string) => void, private readonly log: (message: string, error: unknown) => void) {}

  /**
   * Watch exactly these folders from now on.
   * @param folders - the folders, by plugin.
   */
  follow(folders: ReadonlyMap<string, string>): void {
    for (const [id, { folder, stop }] of this.watched) {
      if (folders.get(id) === folder) continue
      stop()
      this.watched.delete(id)
    }
    for (const [id, folder] of folders) {
      if (!this.watched.has(id)) this.watched.set(id, { folder, stop: this.start(id, folder) })
    }
  }

  /** Watch nothing any more. */
  close(): void {
    this.follow(new Map())
  }

  private start(id: string, folder: string): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const report = (error: unknown): void => { this.log(`The folder of ${id} cannot be watched`, error) }
    try {
      const watcher = watch(folder, { recursive: true }, (_event, path) => {
        const isIgnored = path?.split(sep).some(part => IGNORED_FOLDERS.has(part)) === true
        if (isIgnored) return
        clearTimeout(timer)
        timer = setTimeout(() => { this.changed(id) }, QUIET_MS)
      })
      watcher.on('error', report)
      return () => {
        clearTimeout(timer)
        watcher.close()
      }
    } catch (error) {
      report(error)
      return () => { /* Nothing was started. */ }
    }
  }
}
