import { setTimeout as delay } from 'node:timers/promises'
import { checkExitMs, stopMs } from '@openatelier/backend-core-guard'
import type { Records } from './records.ts'
import type { TerminalPalette } from '@openatelier/contracts-backend'
import type { TerminalCreate, TerminalReply } from '../protocol.ts'
import { Session, type ShellHost } from './session.ts'

const undoMs = 8000
export type Roster = Extract<TerminalReply, { type: 'roster' }>
export type Update = Roster | Extract<TerminalReply, { type: 'opened' }>

interface Slot {
  session: Session
  saved: boolean
  timer?: NodeJS.Timeout
  /** Runs until a viewer comes. Its tab may have been closed before the shell was up, and then nothing else ends it. */
  unseen?: NodeJS.Timeout
  closing?: Promise<void>
}

/** Lives with the PTYs, not with any one backend connection. */
export class Registry {
  private readonly slots = new Map<string, Slot>()
  private readonly host: ShellHost
  private readonly records: Records
  private readonly changed: (update: Update) => void
  private tabs: Set<string> | null = null
  private openings = Promise.resolve()
  private stopping = false
  private palette!: TerminalPalette

  constructor(host: ShellHost, records: Records, changed: (update: Update) => void) {
    this.host = host
    this.records = records
    this.changed = changed
  }

  private snapshot(): Roster {
    const roster: Roster = { type: 'roster', items: [], hidden: [] }
    for (const [id, slot] of this.slots) {
      if (slot.timer || slot.closing) roster.hidden.push(id)
      else roster.items.push(slot.session.info)
    }
    return roster
  }

  setPalette(palette: TerminalPalette) {
    this.palette = palette
    for (const slot of this.slots.values()) slot.session.setPalette(palette)
  }

  setTabs(tabs: string[] | null) {
    this.tabs = tabs && new Set(tabs)
    for (const [id, slot] of this.slots) {
      if (slot.closing) continue
      if (!this.tabs || this.tabs.has(id)) {
        if (this.tabs) slot.saved = true
        clearTimeout(slot.timer)
        delete slot.timer
      } else if (slot.saved && !slot.timer) {
        this.removed(id, slot)
      }
    }
    this.changed(this.snapshot())
  }

  private removed(id: string, slot: Slot) {
    // Only a live shell can be kept for undo. Hidden IDs still occupy a running slot.
    if (slot.session.info.state === 'running') this.countdown(id, slot)
    else this.finish(id)
  }

  private finish(id: string) {
    void this.close(id).catch(() => this.records.log('终端收尾失败'))
  }

  private countdown(id: string, slot: Slot) {
    clearTimeout(slot.timer)
    slot.timer = setTimeout(() => this.finish(id), undoMs)
  }

  get(id: string, renew = false) {
    const slot = this.slots.get(id)
    if (!slot || slot.closing) throw new Error('终端不存在')
    // An attach can arrive before the restored tab is saved, or from a stale window.
    if (renew && slot.timer) this.countdown(id, slot)
    return slot.session
  }

  /** The session, for a viewer that is about to attach. */
  view(id: string) {
    const session = this.get(id, true)
    clearTimeout(this.slots.get(id)!.unseen)
    return session
  }

  private abandon(id: string) {
    // Without a known layout the tab may exist. A tab that cannot be saved is still seen by its page.
    if (this.tabs && !this.slots.get(id)?.saved) this.finish(id)
  }

  async create(options: TerminalCreate, full: boolean) {
    const { id } = options
    const prior = this.slots.get(id)
    if (this.stopping) throw new Error('终端进程正在退出')
    // A retiring host may renew an existing session, but cannot recreate one it has just released.
    if (prior?.closing) await prior.closing
    if (!prior) {
      const session = new Session(this.host, this.records, options, this.palette, full, () => {
        const slot = this.slots.get(id)
        if (slot?.timer && slot.session.info.state !== 'running') return this.finish(id)
        this.changed(this.snapshot())
      })
      // Report in creation order even when a later shell exits normally before an earlier one settles.
      const { cwd } = options
      this.openings = this.openings.then(async () => {
        await session.ready
        if (await session.started && !this.stopping) this.changed({ type: 'opened', cwd })
      }).catch(() => this.records.log('终端启动结果未能送达'))
      this.slots.set(id, { session, saved: this.tabs?.has(id) ?? false, unseen: setTimeout(() => this.abandon(id), undoMs) })
      this.changed(this.snapshot())
    }
    const session = this.get(id, true)
    await session.ready
    return session.info
  }

  private async retire(session: Session) {
    const deadline = AbortSignal.timeout(stopMs)
    const expired = new Promise<false>(resolve => deadline.addEventListener('abort', () => resolve(false), { once: true }))
    async function retry() {
      while (!deadline.aborted) {
        try {
          await session.close()
          return true
        } catch {
          // Retry without waiting for a layout change. The same deadline covers all attempts.
          await delay(checkExitMs)
        }
      }
      return false
    }
    if (await Promise.race([retry(), expired])) return
    this.records.log('终端收尾超时，已释放编号')
    void session.release().catch(() => this.records.log('终端画面释放失败'))
  }

  private async close(id: string) {
    const slot = this.slots.get(id)
    if (!slot) return
    if (slot.closing) return slot.closing
    clearTimeout(slot.unseen)
    clearTimeout(slot.timer)
    delete slot.timer
    slot.closing = this.retire(slot.session).then(() => {
      this.slots.delete(id)
    }).finally(() => {
      delete slot.closing
      this.changed(this.snapshot())
    })
    this.changed(this.snapshot())
    return slot.closing
  }

  async dispose() {
    this.stopping = true
    const results = await Promise.allSettled([...this.slots.keys()].map(id => this.close(id)))
    const failures = results.filter(result => result.status === 'rejected')
    if (failures.length) {
      this.records.log('终端收尾失败')
      throw new AggregateError(failures.map(result => result.reason), '终端收尾失败')
    }
  }
}
