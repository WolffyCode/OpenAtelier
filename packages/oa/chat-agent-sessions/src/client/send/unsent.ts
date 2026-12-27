/** One dismissible message per conversation. No file data is persisted. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { storedMap, storeMap } from '../stored.ts'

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

type Notice<Item> = Failure<Item> & { readonly missingAttachments: boolean; readonly combined?: true }
type Saved = Omit<Notice<never>, 'attachments'>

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

/** A restored failure can be superseded by success. A separate draft stays until the user acts. */
export class Unsent<Item> {
  readonly current = createSnapshotStore<ReadonlyMap<string, Notice<Item>>>(new Map())

  constructor() {
    const entries = new Map<string, Notice<Item>>()
    for (const [id, saved] of storedMap<string, Saved>(storageKey)) {
      entries.set(id, { ...saved, attachments: [] })
    }
    this.current.set(entries)
  }

  /**
   * @param id - Conversation id.
   * @param failure - Original cause and message contents, including files still available locally.
   */
  failed(id: string, failure: Failure<Item>): void {
    const before = this.current.getSnapshot().get(id)
    if (!before || before.restored) {
      this.put(id, { ...failure, missingAttachments: false })
      return
    }
    if (failure.restored) {
      this.put(id, { ...before, words: failure.words })
      return
    }
    this.put(id, {
      ...failure, ...appendDraft(before, failure), restored: false, combined: true,
      missingAttachments: before.missingAttachments,
    })
  }

  /**
   * @param id - Conversation that accepted a message.
   * @param shown - Notice visible at the time the user submitted that message.
   */
  succeeded(id: string, shown: string | undefined): void {
    const notice = this.current.getSnapshot().get(id)
    if (notice?.restored && notice.messageId === shown) this.dismiss(id)
  }

  /**
   * @param id - Conversation whose history or queue changed.
   * @param messageId - Id actually observed in that conversation.
   * @param draft - Draft at the time the message was observed.
   * @returns Whether the caller should clear the still-unchanged restored draft.
   */
  observed(id: string, messageId: string, draft: Draft<Item>): boolean {
    const notice = this.current.getSnapshot().get(id)
    if (!notice || notice.combined || notice.kind !== 'unknown' || notice.messageId !== messageId) return false
    const unchanged = notice.restored && notice.text === draft.text && notice.attachments.length === draft.attachments.length
      && notice.attachments.every((item, index) => draft.attachments[index] === item)
    this.dismiss(id)
    return unchanged
  }

  /**
   * @param id - Conversation whose separate message the user wants back.
   * @param draft - Current input to append to.
   * @returns The new draft or undefined if there is no separate message.
   */
  takeBack(id: string, draft: Draft<Item>): Draft<Item> | undefined {
    const notice = this.current.getSnapshot().get(id)
    if (!notice || notice.restored) return undefined
    const combined = appendDraft(draft, notice)
    this.dismiss(id)
    return combined
  }

  /** @param id - Conversation whose notice the user closed. */
  dismiss(id: string): void {
    if (this.current.getSnapshot().has(id)) this.put(id, undefined)
  }

  private put(id: string, notice: Notice<Item> | undefined): void {
    const entries = new Map(this.current.getSnapshot())
    if (notice) entries.set(id, notice)
    else entries.delete(id)
    this.current.set(entries)
    const saved = storedMap<string, Saved>(storageKey)
    if (notice) {
      const { attachments, ...words } = notice
      saved.set(id, { ...words, missingAttachments: words.missingAttachments || attachments.length > 0 })
    } else {
      saved.delete(id)
    }
    try {
      storeMap(storageKey, saved)
    } catch (error) {
      console.warn('unsent save', error instanceof DOMException ? error.code : undefined)
    }
  }
}
