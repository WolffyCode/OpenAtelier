import { randomUUID } from 'node:crypto'
import { statSync, unwatchFile, watchFile, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { openRecords, privateFile } from '@openatelier/backend-core-records'
import {
  applyPreferences, BackendError, methods, parsePreferencesFeed,
  type PreferenceBatch, type PreferenceEdit, type Preferences, type PreferencesFeed, type Source, type TerminalDirectories,
} from '@openatelier/contracts-backend'

const limit = 10
const terminals = z.array(z.string().refine(isAbsolute)).max(limit).refine(paths => new Set(paths).size === paths.length)
/** The terminal's folders share the file with the last choices for conversations. */
type Stored = Preferences & { terminalDirectories: string[] }
type Change = PreferenceEdit | { terminalDirectories: string[] }

function parse(value: unknown): Stored {
  const { terminalDirectories, ...records } = value as Stored
  const result = terminals.safeParse(terminalDirectories)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return { ...parsePreferencesFeed({ revision: 0, records }).records, terminalDirectories: result.data }
}

function apply(stored: Stored, edits: readonly Change[]): Stored {
  let next = stored
  for (const change of edits) next = 'terminalDirectories' in change ? { ...next, ...change } : { ...next, ...applyPreferences(next, [change]) }
  return next
}

function isDirectory(path: string): boolean | undefined {
  try { return statSync(path).isDirectory() }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? false : undefined
  }
}

/** One owner for the last choices in this data root. Each feed exposes only its own fields. */
export function openPreferences(root: string) {
  const pageId = randomUUID()
  let sequence = 0
  const store = openRecords<Stored, Change>(privateFile(root, 'preferences.json', 1024 * 1024), {
    name: '偏好存档 preferences.json',
    initial: () => ({ terminalDirectories: [] }),
    parse, apply,
  })

  function saved() {
    return store.read()?.records.terminalDirectories ?? []
  }

  function openedTerminal(path: string) {
    if (!isAbsolute(path) || !isDirectory(path)) return
    const { revision, records } = store.load()
    const prior = records.terminalDirectories
    const next = [path, ...prior.filter(item => item !== path && isDirectory(item) !== false)].slice(0, limit)
    if (prior.length !== next.length || prior.some((item, index) => item !== next[index])) {
      store.edit({ pageId, sequence: ++sequence, baseRevision: revision, edits: [{ terminalDirectories: next }] })
    }
  }

  const directories: Source<TerminalDirectories> = {
    getSnapshot: () => ({ home: homedir(), paths: saved().filter(path => isDirectory(path) !== false) }),
    subscribe(changed, failed) {
      // Keep watching a missing path until the next successful opening prunes it.
      const watched = new Set<string>()
      function status(stat: Stats, prior: Stats) {
        if (!stat.isDirectory() || !prior.isDirectory()) changed()
      }
      function observe(paths: string[]) {
        for (const path of watched) {
          if (paths.includes(path)) continue
          unwatchFile(path, status)
          watched.delete(path)
        }
        for (const path of paths) {
          if (watched.has(path)) continue
          watchFile(path, { persistent: false, interval: 400 }, status)
          watched.add(path)
        }
      }
      observe(saved())
      const off = store.source.subscribe(() => {
        const snapshot = store.source.getSnapshot()
        if (!snapshot.revision) return
        observe(snapshot.records.terminalDirectories)
        changed()
      }, failed)
      return () => {
        off()
        observe([])
      }
    },
  }
  const choices: Source<PreferencesFeed> = {
    // Reading does not create the file. It stays absent until something is chosen.
    getSnapshot() {
      const saved = store.read()
      if (!saved) return { revision: 0, records: {} }
      const { terminalDirectories, ...records } = saved.records
      return { revision: saved.revision, records }
    },
    subscribe: store.source.subscribe,
  }
  return {
    directories, openedTerminal,
    backend: {
      [methods.readPreferences]: () => choices,
      [methods.editPreferences]: async (batch: PreferenceBatch) => store.edit(batch),
    },
  }
}
