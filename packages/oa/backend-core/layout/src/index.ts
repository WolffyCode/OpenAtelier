/** Synchronous compare-and-save under the private runtime's exclusive data-root lease. */
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, unlinkSync, writeFileSync, type Stats,
} from 'node:fs'
import { join } from 'node:path'
import {
  BackendError, methods, openTabs, validLayoutTabs, parseLayoutSnapshot,
  type LayoutSnapshot, type LayoutWrite, type OpenTabs, type Source,
} from '@openatelier/contracts-backend'

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

function owned(stat: Stats) {
  return stat.uid === process.getuid?.() && !(stat.mode & 0o077)
}

function protect<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.unavailable')
  }
}

function freezeSnapshot(snapshot: OpenTabs | null) {
  const pending: unknown[] = [snapshot]
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== 'object') continue
    Object.freeze(value)
    for (const child of Object.values(value)) pending.push(child)
  }
  return snapshot
}

function tabState() {
  let current: OpenTabs | null = null
  const listeners = new Set<() => void>()
  const source: Source<OpenTabs | null> = {
    getSnapshot: () => current,
    subscribe(changed) {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
  }
  function publish(next: OpenTabs | null) {
    if (next?.revision === current?.revision) return
    current = freezeSnapshot(next)
    for (const changed of listeners) {
      try { changed() } catch {
        // The commit is already durable; a listener must not cause a retry or expose document contents.
        console.error('OpenAtelier: 画布页签监听器执行失败')
      }
    }
  }
  function update({ revision, layout }: LayoutSnapshot) {
    if (layout === null) return publish({ revision, tabs: [] })
    const doc = JSON.parse(layout)
    publish(validLayoutTabs(doc) ? { revision, tabs: openTabs(doc) } : null)
  }
  return { source, publish, update }
}

/** A saved canvas belongs to the data root, independent of the active conversation workspace. */
export function openLayout(dataRoot: string) {
  const root = join(dataRoot, 'layout')
  protect(() => mkdirSync(root, { mode: 0o700, recursive: true }))
  const identity = protect(() => lstatSync(root))
  const file = join(root, 'layout.json')
  const tabs = tabState()
  let latest = 0

  function checkRoot() {
    const stat = lstatSync(root, { throwIfNoEntry: false })
    if (!stat?.isDirectory() || !owned(stat) || stat.dev !== identity.dev || stat.ino !== identity.ino || realpathSync(root) !== root) {
      throw new BackendError('oa:error.forbidden')
    }
  }

  function read(): LayoutSnapshot {
    checkRoot()
    const existing = lstatSync(file, { throwIfNoEntry: false })
    if (!existing) {
      if (latest !== 0) throw new BackendError('oa:error.conflict')
      return { revision: 0, layout: null }
    }
    if (!existing.isFile() || !owned(existing) || existing.nlink !== 1) throw new BackendError('oa:error.forbidden')
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = fstatSync(fd)
      if (stat.dev !== existing.dev || stat.ino !== existing.ino || !owned(stat) || stat.nlink !== 1) {
        throw new BackendError('oa:error.forbidden')
      }
      if (stat.size > 8 * 1024 * 1024) throw new BackendError('oa:error.invalid')
      const { schema, checksum, snapshot } = JSON.parse(readFileSync(fd, 'utf8'))
      if (schema !== 'oa:layout.1' || checksum !== digest(JSON.stringify(snapshot))) throw new BackendError('oa:error.invalid')
      const value = parseLayoutSnapshot(snapshot)
      if (!value.revision || value.revision < latest) throw new BackendError('oa:error.conflict')
      latest = value.revision
      return value
    } finally {
      closeSync(fd)
    }
  }

  function write(input: LayoutWrite) {
    const previous = readStored()
    if (input.revision !== previous.revision) throw new BackendError('oa:error.conflict')
    const snapshot = parseLayoutSnapshot({ ...input, revision: previous.revision + 1 })
    const body = JSON.stringify({ schema: 'oa:layout.1', checksum: digest(JSON.stringify(snapshot)), snapshot })
    const temporary = file + '.' + randomUUID()
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, body)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      checkRoot()
      renameSync(temporary, file)
    } catch (error) {
      checkRoot()
      unlinkSync(temporary)
      throw error
    }
    latest = snapshot.revision
    return snapshot
  }

  function readStored() {
    try { return protect(read) } catch (error) {
      tabs.publish(null)
      throw error
    }
  }

  function load() {
    const snapshot = readStored()
    tabs.update(snapshot)
    return snapshot
  }

  function save(input: LayoutWrite) {
    const snapshot = protect(() => write(input))
    tabs.update(snapshot)
    return snapshot
  }

  return {
    load, save,
    openTabs: () => tabs.source,
    backend: {
      [methods.loadLayout]: async () => load(),
      [methods.saveLayout]: async (input: LayoutWrite) => save(input),
    },
  }
}
