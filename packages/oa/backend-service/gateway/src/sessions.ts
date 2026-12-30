import { createHash } from 'node:crypto'
import { BackendError } from '@openatelier/contracts-backend'
import type { openLogin } from './login.ts'

const idleMs = 12 * 60 * 60 * 1000
const renewMs = 60_000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export interface Session {
  readonly key: string
  readonly expires: number
  connect(): (() => void) | undefined
}

export function openSessions(login: ReturnType<typeof openLogin>, port: number) {
  const entries = new Map<string, { expires: number; connected: number }>()
  for (const { hash, expires } of login.restore(port)) {
    if (expires > Date.now()) entries.set(hash, { expires, connected: 0 })
  }

  function save() {
    login.save({ port, sessions: Array.from(entries, ([hash, { expires }]) => ({ hash, expires })) })
  }

  function prune(now: number) {
    const before = entries.size
    for (const [key, entry] of entries) {
      if (!entry.connected && entry.expires <= now) entries.delete(key)
    }
    return before !== entries.size
  }

  function renew() {
    const now = Date.now()
    let changed = prune(now)
    for (const entry of entries.values()) {
      if (!entry.connected) continue
      entry.expires = now + idleMs
      changed = true
    }
    if (changed) save()
  }

  function issue(value: string) {
    const now = Date.now()
    prune(now)
    if (entries.size >= 128) throw new BackendError('oa:error.unavailable')
    entries.set(digest(value), { expires: now + idleMs, connected: 0 })
    save()
  }

  function lookup(value: string): Session | undefined {
    const key = digest(value)
    if (prune(Date.now())) save()
    const entry = entries.get(key)
    if (!entry) return
    return {
      key,
      get expires() { return entry.expires },
      connect() {
        if (!entry.connected && entry.expires <= Date.now()) return
        if (++entry.connected === 1) {
          entry.expires = Date.now() + idleMs
          save()
        }
        return () => {
          if (--entry.connected) return
          entry.expires = Date.now() + idleMs
          save()
        }
      },
    }
  }

  save()
  const timer = setInterval(renew, renewMs)
  return { issue, lookup, close: () => clearInterval(timer) }
}
