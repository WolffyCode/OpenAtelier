import { closeSync, constants, fstatSync, ftruncateSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/** A private, bounded timeline shared by the retiring desktop, the progress panel and its successor. */
export function openJournal(profile: string) {
  const logs = join(profile, 'logs')
  mkdirSync(logs, { mode: 0o700, recursive: true })
  const fd = openSync(join(logs, 'update.jsonl'), constants.O_CREAT | constants.O_APPEND | constants.O_RDWR |
    constants.O_NONBLOCK | constants.O_NOFOLLOW, 0o600)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.() || file.mode & 0o077) throw new Error('Invalid journal')
    if (file.size >= 256 * 1024) ftruncateSync(fd)
    return fd
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

interface WindowState {
  windowId: number
  visible?: boolean
  focused?: boolean
  minimized?: boolean
  hidden?: boolean
  onScreen?: boolean
}

/** Never log page data, exception messages, launch parameters or paths. */
export function recordEvent(app: { profile: string, version: string }, attempt: string | undefined,
  event: string, state?: WindowState) {
  try {
    const fd = openJournal(app.profile)
    try {
      writeSync(fd, JSON.stringify({ at: Date.now(), pid: process.pid, version: app.version, attempt, event, ...state }) + '\n')
    } finally { closeSync(fd) }
  } catch {
    console.warn('未能记录更新阶段。')
  }
}
