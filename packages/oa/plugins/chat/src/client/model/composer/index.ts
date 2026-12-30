import { methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, RemoteError } from '@openatelier/contracts-backend'
import type { ChatPart, ChatState, ComposerState, Draft, MessageContent } from '../types.ts'
import { createAttachments } from './attachments/index.ts'
import { reconcileAttachments, restoreAttachments } from '../draft.ts'
import { messageQueue } from './queue.ts'
import { canRestore, failedFirst, hasTwoDrafts, pendingCreation, waitingMessages } from './kept.ts'
import { creating, submission } from './submit.ts'

export { canSend, creating } from './submit.ts'
export { canRestore, failedFirst, failureText, hasTwoDrafts, waitingMessages } from './kept.ts'

/** Nothing was sent yet, or it was taken back. */
export function isBlank(state: ChatState) {
  return !state.session.target && !creating(state) && !failedFirst(state).length
}

export function working(state: ChatState) {
  return state.timeline.running || creating(state)
}

export function canStop(state: ChatState) {
  const { session, composer } = state
  return session.connection === 'oa:ready' && !composer.stopping &&
    (creating(state) ? composer.sending : !!session.agent && state.timeline.running)
}

function restored(draft: Draft) {
  const error = draft.failure ? { ...draft.failure, message: '消息未送达，请核对后重试。' } : null
  const inputId = draft.inputId ?? (draft.text || draft.attachments?.length ? crypto.randomUUID() : undefined)
  return { inputId, text: draft.text ?? '', kept: draft.kept ?? [], first: draft.first ?? [], error }
}

export function composer(draft: Draft, created: (agent: AgentSnapshotPayload, accept: () => void) => void,
  settle: () => (apply: () => void) => void, sent: () => void, edited: (apply: () => void) => void,
  missingFolder: (defaultDirectory: string, refusedDirectory: string | undefined, restore: () => void) => void,
  saved?: () => Promise<void>): ChatPart<'composer'> {
  const draftId = draft.draftId ?? crypto.randomUUID()
  function preview(kept: ComposerState['kept']) {
    const first = pendingCreation({ kept })
    return first ? [{ messageId: draftId + ':initial-message', text: first.text, attachments: first.attachments }] : []
  }
  return {
    initial: { ...restored(draft), draftId, outgoing: preview(draft.kept ?? []), sending: false, stopping: false,
      stopError: null, receipt: null, attachments: restoreAttachments(draft) },
    start(host) {
      const { read, write, api } = host
      let revision = 0
      let cancellation: { turnId?: string } | undefined

      const queue = messageQueue(host, (message, kept) => {
        const current = read().composer
        if (current.attachments.some(row => !row.attachment)) {
          write({ kept: [...kept, { ...message, id: crypto.randomUUID(), step: 'unsent' }] })
        } else edit({ ...appended(message), inputId: crypto.randomUUID(), kept })
      }, saved ?? (async () => {}))

      const { submit, disconnected, releaseWaiting, check, isWanted, stopChecking } =
        submission(host, () => revision, created, sent, missingFolder, cancel, saved)
      const files = createAttachments({ read, write(change) {
        if (change.attachments) edit(change)
        else write(change)
      } })

      function appended({ text: added, attachments }: MessageContent) {
        const { text, attachments: current } = read().composer
        return { text: text && added ? text + '\n' + added : text || added,
          attachments: [...current, ...restoreAttachments({ attachments })] }
      }

      function delivered(ids: Set<string>) {
        const { outgoing, kept } = read().composer
        const rest = outgoing.filter(row => !ids.has(row.messageId))
        if (rest.length !== outgoing.length) write({ outgoing: rest })
        // The queue sent it before the withdrawal, so there is nothing left to put back.
        const unsettled = kept.filter(message => !message.queuedId || !ids.has(message.queuedId))
        if (unsettled.length !== kept.length) write({ kept: unsettled })
      }

      function syncStop() {
        if (!cancellation) return
        const { running, turnId } = read().timeline
        if (running && (!turnId || !cancellation.turnId || turnId === cancellation.turnId)) {
          cancellation.turnId ??= turnId
          return
        }
        cancellation = undefined
        write({ stopping: false })
      }

      async function stop() {
        const client = api()
        const state = read()
        if (!client || !canStop(state)) return
        if (creating(state)) {
          write({ ...releaseWaiting(), stopping: true, stopError: null })
          return
        }
        if (state.session.agent) await cancel(state.session.agent.id)
      }

      async function cancel(agentId: string) {
        const client = api()
        if (!client) return
        const operation = { turnId: read().timeline.turnId }
        const complete = settle()
        cancellation = operation
        write({ ...releaseWaiting(), stopping: true, stopError: null })
        if (api() !== client) return
        try {
          await client.invoke(methods.cancel, [agentId])
          if (cancellation === operation && !read().timeline.running) syncStop()
        } catch (error) {
          complete(() => {
            if (cancellation !== operation) return
            cancellation = undefined
            write({ stopping: false, stopError: remoteError(error) })
          })
        }
      }
      function edit(change: Partial<ComposerState>) {
        revision++
        const current = read().composer
        // Removing the last visible file must not detach a concurrent upload in another window.
        const occupied = change.attachments !== undefined || (change.text ?? current.text) || current.attachments.length
        const inputId = occupied ? change.inputId ?? current.inputId ?? crypto.randomUUID() : undefined
        edited(() => write({ ...change, inputId }))
      }
      function setText(text: string) {
        edit({ text })
      }
      /** What the user can decide about: this one, or the newest. */
      function waitingMessage(id?: string) {
        const waiting = waitingMessages(read().composer)
        return id === undefined ? waiting[0] : waiting.find(message => message.id === id)
      }
      function restoreUnsent(id?: string) {
        const { composer } = read()
        const message = waitingMessage(id)
        if (!message || !canRestore(composer)) return
        if (message.creation) stopChecking()
        const rest = composer.kept.filter(item => item.id !== message.id)
        if (hasTwoDrafts(composer)) return edit({ ...appended(message), inputId: crypto.randomUUID(), kept: rest })
        const { text } = composer
        const attachments = composer.attachments.flatMap(row => row.attachment ? [row.attachment] : [])
        const hasDraft = text || attachments.length
        edit({ inputId: crypto.randomUUID(), text: message.text, attachments: restoreAttachments(message),
          kept: hasDraft ? [...rest, { id: crypto.randomUUID(), text, attachments, step: 'unsent' }] : rest })
      }
      return {
        commands: {
          ...queue.commands, setText, stop, restoreUnsent,
          addFiles: files.addFiles, removeAttachment: files.removeAttachment, retryAttachment: files.retryAttachment,
          adoptAttachment: files.adoptAttachment,
          discardUnsent(id) {
            const { composer } = read()
            const message = waitingMessage(id)
            if (composer.sending || !message) return
            if (message.creation) stopChecking()
            write({ kept: composer.kept.filter(item => item.id !== message.id), error: null })
          },
          send: behavior => submit(false, behavior),
          retryInitial: () => submit(true),
          dismissNotice() { write({ error: null, stopError: null, queueError: null }) },
        },
        connected() {
          queue.connect()
          check()
        },
        restoreSettled: queue.connect,
        receive(item) {
          syncStop()
          if (item.kind !== 'update' || item.value.type !== 'agent_stream') return
          const event = item.value.payload.event
          if (event.type === 'timeline' && event.item.type === 'user_message' && event.item.clientMessageId) {
            delivered(new Set([event.item.clientMessageId]))
          }
        },
        page(page) {
          delivered(new Set(page.entries.flatMap(({ item }) =>
            item.type === 'user_message' && item.clientMessageId ? [item.clientMessageId] : [])))
        },
        snapshot() { syncStop(); queue.connect() },
        restore(draft) {
          if (read().session.target || !isWanted(draft.kept ?? [])) stopChecking()
          revision++
          const held = new Map(read().composer.kept.map(message => [message.id, message]))
          function reconciled(message: ComposerState['kept'][number]): ComposerState['kept'][number] {
            const own = held.get(message.id)
            // Another window can only guess how a delivery from here ended.
            if (own?.active && own.step !== message.step) return own
            const failure = message.failure ?? own?.failure
            if (own?.active) return { ...message, active: true, ...(failure && { failure }) }
            return own?.reason && message.step === 'failed' ? { ...message, reason: own.reason } : message
          }
          const next = restored(draft)
          const { composer, session } = read()
          const pending = !session.target && !composer.sending && !composer.unchecked
          write({ ...next, ...(pending && { outgoing: preview(next.kept) }),
            kept: next.kept.map(reconciled),
            ...reconcileAttachments(draft, read().composer) })
          if (!composer.unchecked) check()
        },
        disconnected(error) { queue.close(); disconnected(error) },
        dispose() { stopChecking(); queue.close(); files.dispose() },
      }
    },
  }
}
