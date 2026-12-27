/** Independent restored and separate notices per conversation. No file data is persisted. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { storeMap } from '../stored.ts'
import { SendWindow, reportStorageError } from './window.ts'

const storageKey = 'oa.unsent'

interface Draft<Item> {
  readonly text: string
  readonly attachments: readonly Item[]
}

interface Failure<Item> extends Draft<Item> {
  readonly kind: 'rejected' | 'unknown'
  readonly words: string
  readonly messageId: string
  readonly restored: boolean
}

type Notice<Item> = Omit<Failure<Item>, 'restored'> & { readonly missingAttachments: boolean; readonly combined?: true }
type Slot = 'restored' | 'separate'
type Notices<Item> = Partial<Record<Slot, Notice<Item>>>
interface Change<Item> {
  slot: Slot
  before: Notice<Item> | undefined
  notice: Notice<Item> | undefined
}

interface Sending {
  readonly messageId: string
  readonly text: string
  readonly hasAttachments: boolean
  window: string
}

interface Saved extends Partial<Record<Slot, Omit<Notice<never>, 'attachments'>>> {
  sending?: Sending[]
}

function read(): Map<string, Saved> {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(entries)) return new Map()
    return new Map(entries as [string, Saved][])
  } catch (error) {
    reportStorageError('unsent read', error)
    return new Map()
  }
}

function save(entries: Map<string, Saved>): void {
  try {
    storeMap(storageKey, entries)
  } catch (error) {
    reportStorageError('unsent save', error)
  }
}

/**
 * @param draft - Current text and attachments, including edits since a request started.
 * @param incoming - An unsent or withdrawn message to edit.
 * @returns The combined draft, preserving the order of both messages.
 */
export function appendDraft<Item>(draft: Draft<Item>, incoming: Draft<Item>): Draft<Item> {
  return {
    text: [draft.text, incoming.text].filter(Boolean).join('\n\n'),
    attachments: [...draft.attachments, ...incoming.attachments],
  }
}

function combine<Item>(before: Notice<Item>, incoming: Notice<Item>): Notice<Item> {
  return {
    ...incoming, ...appendDraft(before, incoming), combined: true,
    missingAttachments: before.missingAttachments || incoming.missingAttachments,
  }
}

/** A restored failure can be superseded by success. A separate draft stays until the user acts. */
export class Unsent<Item> {
  readonly current = createSnapshotStore<ReadonlyMap<string, Notices<Item>>>(new Map())

  private readonly owner = new SendWindow()
  /** Recheck these conversations once both history and queue snapshots are available. */
  readonly recovering = createSnapshotStore<ReadonlyMap<string, readonly Sending[]>>(new Map())
  readonly ready: Promise<void>

  constructor() {
    const entries = new Map<string, Notices<Item>>()
    for (const [id, { restored, separate }] of read()) {
      if (!restored && !separate) continue
      const notices: Notices<Item> = {}
      if (restored) notices.restored = { ...restored, attachments: [] }
      if (separate) notices.separate = { ...separate, attachments: [] }
      entries.set(id, notices)
    }
    this.current.set(entries)
    this.ready = this.owner.start((canTake) => {
      const saved = read()
      const claimed = new Map(this.recovering.getSnapshot())
      let changed = false
      for (const [id, entry] of saved) {
        const found = entry.sending?.filter(item => canTake(item.window))
        if (!found?.length) continue
        for (const message of found) message.window = this.owner.id
        claimed.set(id, [...claimed.get(id) ?? [], ...found])
        changed = true
      }
      if (!changed) return
      save(saved)
      this.recovering.set(claimed)
    })
  }

  /** Release the window's lock and cancel any outstanding startup wait. */
  dispose(): void {
    this.owner.dispose()
  }

  /**
   * @param id - Conversation that released a draft.
   * @param messageId - Id already assigned to the provisional row.
   * @param draft - Original user text and local items. Only attachment presence survives a reload.
   */
  sending(id: string, messageId: string, draft: Draft<Item>): void {
    const saved = read()
    const entry = saved.get(id) ?? {}
    entry.sending ??= []
    entry.sending.push({ messageId, text: draft.text, hasAttachments: draft.attachments.length > 0, window: this.owner.id })
    saved.set(id, entry)
    save(saved)
  }

  /**
   * @param id - Conversation with newly available evidence.
   * @param history - Last history page's ids, undefined until successfully read.
   * @param queue - First complete queue's ids, undefined until successfully read.
   * @param words - Localized notice that a receipt was lost.
   */
  recover(id: string, history: ReadonlySet<string> | undefined, queue: ReadonlySet<string> | undefined, words: string): void {
    const pending = this.recovering.getSnapshot().get(id)
    if (!pending || !history || !queue) return
    const remaining = new Map(this.recovering.getSnapshot())
    remaining.delete(id)
    this.recovering.set(remaining)
    const missing = pending.filter(item => !history.has(item.messageId) && !queue.has(item.messageId))
    const last = missing.at(-1)
    const resolved = new Set(pending.map(item => item.messageId))
    if (!last) {
      this.finish(id, resolved)
      return
    }
    this.put(id, 'separate', {
      text: missing.map(item => item.text).filter(Boolean).join('\n\n'),
      attachments: [], kind: 'unknown', messageId: last.messageId, words,
      missingAttachments: missing.some(item => item.hasAttachments),
      ...missing.length > 1 && { combined: true },
    }, resolved)
  }

  /**
   * @param id - Conversation id.
   * @param failure - The masked reason and original draft. Each slot keeps its own message identity.
   */
  failed(id: string, failure: Failure<Item>): void {
    const { restored, ...draft } = failure
    const notice = { ...draft, missingAttachments: false }
    const resolved = new Set([failure.messageId])
    this.put(id, restored ? 'restored' : 'separate', notice, resolved)
  }

  /**
   * @param id - Conversation that accepted a message.
   * @param messageId - The completed submission.
   * @param shown - Notice visible at the time the user submitted that message.
   */
  succeeded(id: string, messageId: string, shown: string | undefined): void {
    const notice = this.current.getSnapshot().get(id)?.restored
    const resolved = new Set([messageId])
    if (notice && notice.messageId === shown) this.put(id, 'restored', undefined, resolved)
    else this.finish(id, resolved)
  }

  /**
   * @param id - Conversation whose history or queue changed.
   * @param messageId - Id actually observed in that conversation.
   * @param draft - Draft at the time the message was observed.
   * @returns Whether the caller should clear the still-unchanged restored draft.
   */
  observed(id: string, messageId: string, draft: Draft<Item>): boolean {
    const { restored, separate } = this.current.getSnapshot().get(id) ?? {}
    if (separate?.kind === 'unknown' && !separate.combined && separate.messageId === messageId) {
      this.dismiss(id, 'separate')
    }
    if (restored?.kind !== 'unknown' || restored.messageId !== messageId) return false
    const unchanged = restored.text === draft.text && restored.attachments.length === draft.attachments.length
      && restored.attachments.every((item, index) => draft.attachments[index] === item)
    this.dismiss(id, 'restored')
    return unchanged
  }

  /**
   * @param id - Conversation whose separate message the user wants back.
   * @param draft - Current input to append to.
   * @returns The new draft or undefined if there is no separate message.
   */
  takeBack(id: string, draft: Draft<Item>): Draft<Item> | undefined {
    const notice = this.current.getSnapshot().get(id)?.separate
    if (!notice) return undefined
    this.dismiss(id, 'separate')
    return appendDraft(draft, notice)
  }

  /**
   * @param id - Conversation whose notice the user closed.
   * @param slot - Only the selected notice is dismissed.
   */
  dismiss(id: string, slot: Slot): void {
    if (this.current.getSnapshot().get(id)?.[slot]) this.put(id, slot, undefined)
  }

  private put(id: string, slot: Slot, notice: Notice<Item> | undefined, resolved: ReadonlySet<string> = new Set()): void {
    const entries = new Map(this.current.getSnapshot())
    const slots = { ...entries.get(id) }
    const before = slots[slot]
    if (slot === 'separate' && before && notice) {
      slots.separate = combine(before, notice)
    } else if (notice) slots[slot] = notice
    else if (slot === 'restored') delete slots.restored
    else delete slots.separate
    if (slots.restored || slots.separate) entries.set(id, slots)
    else entries.delete(id)
    this.current.set(entries)
    this.finish(id, resolved, { slot, before, notice })
  }

  private finish(id: string, resolved: ReadonlySet<string>, update?: Change<Item>): void {
    const saved = read()
    const entry = saved.get(id) ?? {}
    const pending = entry.sending?.filter(item => !resolved.has(item.messageId))
    if (pending?.length) entry.sending = pending
    else delete entry.sending
    // A different window may have appended text since this one last displayed the slot.
    const stored = update && entry[update.slot]
    if (update?.notice) {
      let next = update.notice
      if (update.slot === 'separate' && stored) next = combine({ ...stored, attachments: [] }, next)
      const { attachments, ...notice } = next
      entry[update.slot] = { ...notice, missingAttachments: notice.missingAttachments || attachments.length > 0 }
    } else if (update && stored && stored.messageId === update.before?.messageId
      && stored.text === update.before.text && stored.combined === update.before.combined) {
      if (update.slot === 'restored') delete entry.restored
      else delete entry.separate
    }
    if (entry.restored || entry.separate || entry.sending) saved.set(id, entry)
    else saved.delete(id)
    save(saved)
  }
}
