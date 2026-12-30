import { lstatSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { privateFile } from '@openatelier/backend-core-records'
import { BackendError } from '@openatelier/contracts-backend'

interface LoginRecord {
  port: number
  sessions: { hash: string; expires: number }[]
}

type LoginFile = ReturnType<typeof privateFile>

const name = 'login.json'
const open = (root: string) => privateFile(root, name, 64 * 1024)

function validRecord(value: LoginRecord) {
  return Number.isInteger(value?.port) && value.port > 0 && value.port <= 65535 &&
    Object.keys(value).length === 2 && Array.isArray(value.sessions) && value.sessions.every(entry =>
    typeof entry?.hash === 'string' && /^[a-f0-9]{64}$/.test(entry.hash) &&
      Number.isSafeInteger(entry.expires) && Object.keys(entry).length === 2)
}

function readLogin(file: LoginFile): LoginRecord | undefined {
  let text
  try { text = file.read() } catch (error) {
    if (error instanceof BackendError && error.code === 'oa:error.forbidden') {
      console.warn('登录记录不是本人独用的普通文件，不沿用原登录。')
    } else console.warn('登录记录无法读取，不沿用原登录。')
    return
  }
  if (typeof text !== 'string') return
  try {
    const value = JSON.parse(text)
    if (validRecord(value)) return value
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  console.warn('登录记录内容无效，不沿用原登录。')
}

/** Without the file there is nothing to resume. */
function discard(root: string, reason: unknown) {
  const path = join(root, name)
  try {
    rmSync(path, { force: true })
  } catch (error) {
    // A directory of this name was never read as a record.
    if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return
    const [write, removal] = [reason, error].map(cause => (cause as NodeJS.ErrnoException).code)
    throw new BackendError('oa:error.unavailable',
      `${root} 里的旧登录没法作废：login.json 写不进（${write}），也删不掉（${removal}）。请检查磁盘空间和文件权限，再打开一次`)
  }
}

export function openLogin(root: string | undefined, canResume: () => boolean) {
  let file: LoginFile | undefined
  if (root) {
    try { file = open(root) } catch {
      console.warn('登录记录无法读取，不沿用原登录。')
    }
  }
  const previous = file && readLogin(file)
  let retired = false

  function keepInMemory() {
    file = undefined
    console.warn('登录记录无法写入，本次只在内存中保存。')
  }

  function save(record: LoginRecord) {
    if (!file) return
    try {
      file.replace(JSON.stringify(record))
    } catch {
      keepInMemory()
    }
  }

  /** Revokes the old sessions on disk, where a later start would find them. Throws when that is impossible. */
  function retire(port: number) {
    if (!root || retired) return
    try {
      file ??= open(root)
      file.replace(JSON.stringify({ port, sessions: [] }))
    } catch (error) {
      discard(root, error)
      keepInMemory()
    }
    retired = true
  }

  // A fresh launch invalidates old credentials before listening, even if startup subsequently fails.
  if (previous && !canResume()) retire(previous.port)
  return {
    port: previous?.port,
    retire,
    restore(port: number) {
      if (!retired && previous?.port === port && canResume()) return previous.sessions
      retire(port)
      return []
    },
    save,
  }
}
