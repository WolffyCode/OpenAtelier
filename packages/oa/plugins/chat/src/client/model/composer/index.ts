import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload } from '@openatelier/contracts-backend'
import type { ChatCommands, ChatPart, ChatState, Draft } from '../types.ts'
import { draftCreationKey } from './creation-key.ts'
import { resolveSubmissionReadiness } from './readiness.ts'

export function canSend({ session, composer, choices }: ChatState) {
  const isConnected = session.connection === 'oa:ready' && (!session.target || !!session.agent)
  const opening = session.target ? undefined : {
    providerCount: choices.providers?.entries.length ?? 0, provider: choices.draft.provider ?? null,
    hasDirectory: !!session.bootstrap?.workspace, effectiveModelId: null, availableModels: [], isModelLoading: false,
  }
  return resolveSubmissionReadiness({ text: composer.text, attachments: [], isConnected, sending: composer.sending }, opening).ok
}

export function canStop({ session, timeline, composer }: ChatState) {
  return session.connection === 'oa:ready' && !!session.agent && timeline.running && !composer.stopping
}

function restored(draft: Draft) {
  const error = draft.failure ? { ...draft.failure, message: '消息未送达，请核对后重试。' } : null
  return { text: draft.text ?? '', pending: draft.pending ?? null, unsent: draft.unsent ?? null, error }
}

export function composer(draft: Draft, created: (agent: AgentSnapshotPayload, accept: () => void) => void,
  settle: () => (apply: () => void) => void, sent: () => void): ChatPart<'composer'> {
  const draftId = draft.draftId ?? crypto.randomUUID()
  return {
    initial: { ...restored(draft), draftId, sending: false, stopping: false, stopError: null, receipt: null, attachments: [] },
    start({ read, write, backend }) {
      let delivery: { text: string; revision: number; retry: boolean } | undefined
      let revision = 0
      let cancellation: { turnId?: string } | undefined

      function rejected(reason: unknown) {
        if (!delivery) return
        const { text, revision: sent, retry } = delivery
        delivery = undefined
        write({ sending: false, pending: null, error: remoteError(reason), ...(!retry && revision === sent ? { text } : { unsent: text }) })
      }

      async function submit(retry: boolean, behavior?: Parameters<ChatCommands['composer']['send']>[0]) {
        const client = backend()
        const state = read()
        const { session, choices, composer } = state
        const text = retry ? composer.pending ?? composer.unsent : composer.text.trim()
        if (!client || !text || (retry && session.target)) return
        if (!canSend({ ...state, composer: { ...composer, text } })) return
        const attempt = { text, revision, retry }
        delivery = attempt
        sent()
        write({ ...(retry ? { unsent: null } : { text: '' }), pending: text, sending: true, error: null, stopError: null, receipt: null })
        if (delivery !== attempt) return
        try {
          if (!session.agent) {
            const { id: workspaceId, cwd } = session.bootstrap!.workspace!
            const request = { ...choices.draft, workspaceId, cwd,
              initialPrompt: text, clientMessageId: draftId + ':initial-message' }
            const agent = await client[methods.create]({ ...request, idempotencyKey: draftCreationKey(draftId, request) })
            if (delivery !== attempt) return
            created(agent, () => {
              delivery = undefined
              write({ pending: null, sending: false })
            })
            return
          }
          const options = { messageId: crypto.randomUUID(), ...(behavior && { activeTurnBehavior: behavior }) }
          const receipt = await client[methods.send](session.agent.id, text, options)
          if (delivery !== attempt) return
          delivery = undefined
          write({ receipt, pending: null, sending: false })
        } catch (error) {
          if (delivery === attempt) rejected(error)
        }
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
        const client = backend()
        const state = read()
        if (!client || !canStop(state)) return
        const operation = { turnId: state.timeline.turnId }
        const complete = settle()
        cancellation = operation
        write({ stopping: true, stopError: null })
        if (backend() !== client) return
        try {
          await client[methods.cancel](state.session.agent!.id)
        } catch (error) {
          complete(() => {
            if (cancellation !== operation) return
            const failure = remoteError(error)
            const stopping = failure.code === 'oa:error.unconfirmed'
            if (!stopping) cancellation = undefined
            write({ stopping, stopError: failure })
          })
        }
      }
      function setText(text: string) {
        revision++
        write({ text })
      }
      function restoreUnsent() {
        const { unsent, text } = read().composer
        if (!unsent) return
        revision++
        write({ text: unsent, unsent: text || null })
      }
      return {
        commands: {
          setText, stop, restoreUnsent,
          send: behavior => submit(false, behavior),
          retryInitial: () => submit(true),
          dismissNotice() { write({ error: null, stopError: null }) },
        },
        receive: syncStop, snapshot: syncStop,
        restore(draft) {
          revision++
          write(restored(draft))
        },
        disconnected() { rejected(new BackendError('oa:error.unconfirmed')) },
      }
    },
  }
}
