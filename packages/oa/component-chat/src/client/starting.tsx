/**
 * A chat card while the Host is still making its Session (⇧⌘N, K12). The card shows an input at once; what the user
 * types there is kept here and goes into the Session's draft as soon as the Session exists, with every later change,
 * so the card's own input shows it and no key typed meanwhile is lost (owner 2026-12-17, lead's 甲).
 * @module
 */
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { ConversationTarget } from '../contract.ts'
import type { ChatContentProvider } from './service.ts'
import css from './Starting.module.css'

/** The text typed into one chat tab being made. */
export class StartingDraft {
  readonly text: SnapshotStore<string> = createSnapshotStore('')
  private adopt: ((text: string) => void) | undefined

  /**
   * What the user typed; once the Session exists it goes straight into the Session's draft too.
   * @param text - the whole text.
   */
  write(text: string): void {
    this.text.set(text)
    this.adopt?.(text)
  }

  /**
   * The Session exists: its draft becomes what was typed so far, even nothing, and takes every later change. A new
   * conversation may be a blank Session a closed tab left, and its draft is no one's now (12-19 「ni'hao」).
   * @param adopt - writes the text as the Session's whole draft.
   */
  follow(adopt: (text: string) => void): void {
    this.adopt = adopt
    adopt(this.text.getSnapshot())
  }
}

/**
 * The one provider showing a conversation: asked at once when every provider can say, else asked and waited for.
 * @param registered - the providers registered now.
 * @param target - the conversation.
 * @param host - its host.
 * @param signal - aborts the providers' waiting.
 * @returns the provider, or undefined when none or several claim it.
 */
export async function claimantOf(
  registered: readonly ChatContentProvider[], target: ConversationTarget, host: HostId | undefined, signal: AbortSignal,
): Promise<ChatContentProvider | undefined> {
  const answers = await Promise.all(registered.map(async provider => provider.claimNow?.(target, host)
    ?? await provider.resolve(target, host, signal)))
  const claimants = registered.filter((_provider, index) => answers[index] === 'mine')
  return claimants.length === 1 ? claimants[0] : undefined
}

/** The drafts of the chat tabs being made, by the tab's signal (the one its `init` and its starting view both get). */
export class StartingDrafts {
  private readonly drafts = new Map<AbortSignal, StartingDraft>()

  constructor(private readonly providers: HostObservable<readonly ChatContentProvider[]>) {}

  /**
   * The draft of a chat tab being made, made on first use: the tab's starting view mounts before its `init` starts
   * (the canvas starts it once the tab is stored), and both must hold the same draft.
   * @param signal - the tab's signal; the draft is forgotten when it aborts.
   * @returns the tab's draft.
   */
  draftOf(signal: AbortSignal): StartingDraft {
    const existing = this.drafts.get(signal)
    if (existing !== undefined) return existing
    const draft = new StartingDraft()
    this.drafts.set(signal, draft)
    signal.addEventListener('abort', () => { this.drafts.delete(signal) }, { once: true })
    return draft
  }

  /**
   * Set a blank conversation that is used again back to what a new one has, by the provider that will show it.
   * @param target - the conversation.
   * @param host - its host.
   * @param signal - the tab's signal.
   * @returns whether it is as a new one.
   */
  async resetBlank(target: ConversationTarget, host: HostId | undefined, signal: AbortSignal): Promise<boolean> {
    try {
      const provider = await claimantOf(this.providers.getSnapshot(), target, host, signal)
      return await provider?.resetBlank?.(target, host) ?? false
    } catch (error) {
      console.warn('[chat] a blank conversation was not set back and is not used again', error)
      return false
    }
  }

  /**
   * Whether nothing is written in a blank conversation, as the provider showing it says at once.
   * @param target - the conversation.
   * @param host - its host.
   * @returns false too when no provider can say.
   */
  isUnwritten(target: ConversationTarget, host: HostId | undefined): boolean {
    return this.providers.getSnapshot()
      .some(provider => provider.claimNow?.(target, host) === 'mine' && provider.isUnwritten?.(target, host) === true)
  }

  /**
   * Set a blank conversation no tab shows yet to everything another one is set to.
   * @param to - the new conversation.
   * @param from - the one it takes the place of.
   * @param host - the host of both.
   */
  async carrySettings(to: SessionId, from: SessionId, host: HostId | undefined): Promise<void> {
    const target: ConversationTarget = { type: 'session', session: toOaSessionId(from) }
    const provider = this.providers.getSnapshot().find(candidate => candidate.claimNow?.(target, host) === 'mine')
    await provider?.carrySettings?.(to, from)
  }

  /**
   * The Session of a tab being made exists: hand its draft to the provider that will show it. Done before the tab is
   * committed, so its body shows the text when it mounts.
   * @param signal - the tab's signal.
   * @param target - the conversation made.
   * @param host - its host.
   */
  async settle(signal: AbortSignal, target: ConversationTarget, host: HostId | undefined): Promise<void> {
    const draft = this.draftOf(signal)
    const provider = await claimantOf(this.providers.getSnapshot(), target, host, signal)
    if (provider?.adoptDraft === undefined) return
    draft.follow((text) => { provider.adoptDraft?.(target, host, text) })
  }
}

interface StartingProps extends PropsLocale<'oaChat'> {
  drafts: StartingDrafts
}

/**
 * The input of a chat card whose Session is being made: plain text only (references and commands wait for the
 * Session), and it takes the keyboard when the canvas asks, as the card's own input does.
 * @param props - the starting hook, the drafts and the words.
 * @returns the input.
 */
export function StartingChat({ useComponentStarting, drafts, t }: PropsRuntime<'canvas.component.starting'> & StartingProps) {
  const { context, focusRequest, focusTaken } = useComponentStarting()
  const draft = useMemo(() => drafts.draftOf(context.signal), [drafts, context.signal])
  const text = useSyncExternalStore(listener => draft.text.subscribe(listener), () => draft.text.getSnapshot())
  const input = useRef<HTMLTextAreaElement>(null)
  // In the commit that mounts it: a key typed right after ⇧⌘N finds this input already holding the keyboard.
  useLayoutEffect(() => {
    const receive = (): void => {
      const { seq, taken } = focusRequest.getSnapshot()
      if (seq <= taken || input.current === null) return
      input.current.focus({ preventScroll: true })
      focusTaken(seq)
    }
    const stop = focusRequest.subscribe(receive)
    receive()
    return stop
  }, [focusRequest, focusTaken])
  return <div className={css.starting} data-chat-starting=''>
    <textarea
      ref={input}
      className={css.input}
      value={text}
      placeholder={t('starting.placeholder')}
      aria-label={t('starting.placeholder')}
      onChange={(event) => { draft.write(event.target.value) }}
    />
  </div>
}
