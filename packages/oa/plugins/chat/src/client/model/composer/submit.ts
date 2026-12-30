import { methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, CreationQuery, RemoteError } from '@openatelier/contracts-backend'
import { openingFor } from '../choices/index.ts'
import { restoreAttachments } from '../draft.ts'
import type { ChatCalls, ChatCommands, ChatState, PartHost } from '../types.ts'
import { orderAttachments } from './attachments/index.ts'
import { observeCreation } from './recover.ts'
import { creation, isSameSubmission } from './creation-key.ts'
import { failedFirst, hasTwoDrafts, interruptedCode, pendingCreation, undeliveredCode } from './kept.ts'
import { resolveSubmissionReadiness } from './readiness.ts'
import type { ComposerState, HeldMessage, UploadedAttachment } from './types.ts'

const failureOf = ({ name, code }: RemoteError) => ({ name, ...(code && { code }) })

/** How long a request can take from the tab to the backend. */
const admissionTime = 2000

type Behavior = Parameters<ChatCommands['composer']['send']>[0]
type Attempt = {
  id: string
  messageId: string
  revision: number
  retry: boolean
  behavior: Behavior
  done: PromiseWithResolvers<void>
}

export function creating({ session, composer }: ChatState) {
  return !session.target && (composer.sending || !!pendingCreation(composer))
}

export function canSend(state: ChatState) {
  const { session, composer } = state
  if (session.restoring || session.agent?.archivedAt || hasTwoDrafts(composer)) return false
  const starting = creating(state)
  if (starting && (!composer.sending || composer.stopping)) return false
  if (!starting && (session.target ? !session.agent : !openingFor(state))) return false
  return resolveSubmissionReadiness({ ...composer, sending: composer.sending && !starting,
    isConnected: session.connection === 'oa:ready' }).ok
}

export function submission({ read, write, api }: PartHost<ComposerState>, revision: () => number,
  created: (agent: AgentSnapshotPayload, accept: () => void) => void, sent: () => void,
  missingFolder: (defaultDirectory: string, refusedDirectory: string | undefined, restore: () => void) => void,
  stopCreated: (agentId: string) => Promise<void>, saved?: () => Promise<void>) {
  let delivery: Attempt | undefined
  let observing: (() => void) | undefined
  /** The first message that was last asked for. */
  let checked: string | undefined
  // Only the creator can dispatch these messages. A restored tab sees unsent drafts, never work to replay.
  const waiting: Attempt[] = []

  function without(id: string) {
    return read().composer.outgoing.filter(row => row.messageId !== id)
  }

  function others(id: string) {
    return read().composer.kept.filter(message => message.id !== id)
  }

  function releaseWaiting(): Pick<ComposerState, 'kept' | 'outgoing'> {
    const { kept, outgoing } = read().composer
    if (!waiting.length) return { kept, outgoing }
    const held = waiting.splice(0)
    for (const item of held) item.done.resolve()
    return {
      kept: kept.map((row) => {
        if (!held.some(item => item.id === row.id)) return row
        const { active, ...message } = row
        return message
      }),
      outgoing: outgoing.filter(row => !held.some(item => item.messageId === row.messageId)),
    }
  }

  function rejected(error: RemoteError | null, original?: string) {
    if (!delivery) return
    const attempt = delivery
    delivery = undefined
    attempt.done.resolve()
    const { kept, outgoing } = releaseWaiting()
    const result = { sending: false, error, outgoing: outgoing.filter(row => row.messageId !== attempt.messageId),
      ...(!read().session.target && { stopping: false }) }
    const message = kept.find(item => item.id === attempt.id)
    // Another window has already put it back or dropped it.
    if (!message) return write({ ...result, kept })
    const { id, text, attachments, creation } = message
    const isInputFree = !attempt.retry && revision() === attempt.revision
    // Only a folder that is gone takes a first message back on its own, as another one has to be chosen first.
    const isReturned = isInputFree && (!creation || original !== undefined)
    if (isReturned) {
      write({ ...result, kept: kept.filter(row => row.id !== id),
        inputId: crypto.randomUUID(), text: original ?? text, attachments: restoreAttachments({ attachments }) })
      return
    }
    const settled: HeldMessage = creation
      ? { id, text, attachments, step: 'failed', ...(error && { failure: failureOf(error), reason: error.message }) }
      : { id, text, attachments, step: 'unsent' }
    write({ ...result, ...(creation && { error: null }), kept: kept.map(item => item === message ? settled : item) })
  }

  function accepted(client: ChatCalls, agentId: string, attempt: Attempt, result: Partial<ComposerState>) {
    if (delivery !== attempt) return
    attempt.done.resolve()
    const kept = others(attempt.id)
    // An edit in another window can remove a held message before this window gets the creation receipt.
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { id, messageId } = next
      const message = kept.find(row => row.id === id && row.active)
      if (!message) {
        next.done.resolve()
        result.outgoing = (result.outgoing ?? read().composer.outgoing).filter(row => row.messageId !== messageId)
        continue
      }
      delivery = next
      write({ ...result, kept: kept.map(row => row === message ? { ...row, step: 'sent' } : row) })
      if (delivery === next) void send(client, agentId, next, message.text, message.attachments)
      return
    }
    delivery = undefined
    write({ ...result, sending: false, kept })
  }

  async function send(client: ChatCalls, agentId: string, attempt: Attempt, text: string, attachments: UploadedAttachment[]) {
    const { messageId, behavior } = attempt
    try {
      const options = { messageId, activeTurnBehavior: behavior ?? 'steer', attachments }
      const receipt = await client.invoke(methods.send, [agentId, text, options])
      accepted(client, agentId, attempt, { receipt,
        ...(receipt.deliveryStatus === 'queued' && { outgoing: without(messageId) }) })
    } catch (error) {
      if (delivery === attempt) rejected(remoteError(error))
    }
  }

  function enter(client: ChatCalls, agent: AgentSnapshotPayload, attempt: Attempt) {
    if (delivery !== attempt) return
    created(agent, () => {
      if (read().composer.stopping) void stopCreated(agent.id)
      accepted(client, agent.id, attempt, { first: [], unchecked: undefined })
    })
  }

  /** Taken back, dropped or left behind for another one, it is not waited for any longer. Another window's guess does not count. */
  function isWanted(kept: ComposerState['kept']) {
    return kept.some(({ id, creation, step }) => id === checked && (creation || step === 'failed'))
  }

  function stopChecking() {
    if (observing) {
      observing()
      observing = undefined
      if (delivery) unconfirmed(delivery)
    }
    if (read().composer.unchecked) write({ unchecked: undefined })
  }

  /** `isChecked`: it was asked for already, so now the user decides. */
  function unconfirmed(attempt: Attempt, isChecked = false, missing?: CreationQuery) {
    if (delivery !== attempt) return
    delivery = undefined
    attempt.done.resolve()
    const { kept, outgoing } = releaseWaiting()
    const { first, draftId } = read().composer
    // Both windows must pick the same new key, only for a terminal unknown with a confirmed absent agent.
    const submissions = missing ? first.map((item) => {
      const request = creation(item, draftId)
      const key = (request.existing ?? request.workspace).idempotencyKey
      return key === missing.idempotencyKey ? { ...item, retryOf: key } : item
    }) : first
    write({ sending: false, stopping: false, unchecked: isChecked ? attempt.id : undefined, first: submissions,
      outgoing: outgoing.filter(row => row.messageId !== attempt.messageId),
      kept: kept.map(({ active, ...row }) => row.id === attempt.id || !active ? row : { ...row, active }) })
  }

  function disconnected(error: RemoteError) {
    const pending = delivery
    observing?.()
    observing = undefined
    if (pending && !read().session.target && read().composer.kept.some(item => item.id === pending.id && item.creation)) {
      unconfirmed(pending, true)
    } else rejected(error)
  }

  function check() {
    const client = api()
    const { session, composer } = read()
    if (!client || session.target || delivery || observing) return
    const first = composer.kept.find(item => item.step === 'sent' && item.creation)
    if (!first?.creation) return
    const { id, text, attachments, creation: query } = first
    checked = id
    // Another window can have learned meanwhile why it was interrupted.
    const failure = () => read().composer.kept.find(item => item.id === id)?.failure ?? first.failure
    const messageId = composer.draftId + ':initial-message'

    function begin(): Attempt {
      const attempt = delivery = { id, messageId, revision: revision(), retry: false,
        behavior: undefined, done: Promise.withResolvers<void>() }
      const known = failure()
      write({ unchecked: undefined, sending: true, error: null,
        kept: [...others(id), { id, text, attachments, creation: query, step: 'sent', active: true, ...(known && { failure: known }) }],
        outgoing: [...without(messageId), { messageId, text, attachments }] })
      return attempt
    }

    let attempt = begin()
    let admission: ReturnType<typeof setTimeout> | undefined
    const stop = observeCreation(client, query, (result) => {
      if (result === null) {
        clearTimeout(admission)
        // The window that sends saves first, so another one can ask before the request is there.
        admission = setTimeout(() => {
          if (delivery === attempt) rejected({ name: 'Error', message: '', code: failure()?.code ?? undeliveredCode })
        }, admissionTime)
        return
      }
      clearTimeout(admission)
      if (delivery !== attempt) {
        if (!result) return stopChecking()
        attempt = begin()
      }
      if (result !== 'missing-agent' && result && result.phase !== 'completed' && result.phase !== 'failed') return
      observing?.()
      observing = undefined
      if (result === 'missing-agent') return unconfirmed(attempt, true, query)
      if (result?.phase === 'completed' && result.agent && result.agent.id === result.agentId) {
        return enter(client, result.agent, attempt)
      }
      if (result?.phase === 'failed') return rejected({ name: 'Error', message: result.error || '创建对话失败' })
      unconfirmed(attempt, true)
    })
    observing = () => {
      clearTimeout(admission)
      stop()
    }
  }

  async function submit(retry: boolean, behavior?: Behavior) {
    const client = api()
    const state = read()
    const { session, composer } = state
    const old = failedFirst(state).at(-1)
    const hold = !!delivery && creating(state)
    if (!client || (delivery && !hold) || (retry && (delivery || session.target || composer.unchecked || !old))) return
    const input = retry && old ? { ...composer, text: old.text, attachments: restoreAttachments(old) } : composer
    if (!canSend({ ...state, composer: input })) return
    if (!delivery && observing) stopChecking()
    const text = input.text.trim()
    const attachments = orderAttachments(input.attachments)
    // A concurrent edit can return the input ID to another window while this receipt is outstanding.
    const id = retry && old ? old.id : crypto.randomUUID()
    const current = session.agent || hold ? undefined : { text, attachments, opening: openingFor(state)! }
    const messageId = current ? composer.draftId + ':initial-message' : crypto.randomUUID()
    const attempt = { id, revision: revision(), retry, messageId, behavior, done: Promise.withResolvers<void>() }
    if (hold) waiting.push(attempt)
    else delivery = attempt
    sent()
    const firstMessage = current && (composer.first.find(item => isSameSubmission(item, current)) ?? current)
    const request = firstMessage && creation(firstMessage, composer.draftId)
    const query: CreationQuery | undefined = request && (request.existing
      ? { kind: 'agent', idempotencyKey: request.existing.idempotencyKey }
      : { kind: 'workspace', idempotencyKey: request.workspace.idempotencyKey })
    const isNew = !!firstMessage && firstMessage === current
    const outgoing = [...composer.outgoing, { messageId, text, attachments, queued: behavior === 'queue' }]
    let sentFiles = composer.sentFiles
    if (attachments.length || sentFiles?.has(messageId)) {
      const names = new Map(sentFiles)
      if (attachments.length) names.set(messageId, attachments.map(file => file.fileName))
      else names.delete(messageId)
      sentFiles = names
    }
    // Sending another draft leaves the earlier words available, without attaching its old agent to the new draft.
    const kept = others(id).map((item) => {
      if (!query || item.id !== composer.unchecked) return item
      const { creation, ...message } = item
      return message
    })
    write({ ...(query && { unchecked: undefined }), ...(sentFiles && { sentFiles }), ...(!retry && { inputId: undefined, text: '', attachments: [] }),
      ...(isNew && { first: [...composer.first, current] }), outgoing,
      kept: [...kept, { id, text, attachments, step: hold ? 'unsent' : 'sent', active: true, ...(query && { creation: query }) }],
      sending: true, error: null, stopError: null, receipt: null })
    if (hold) return attempt.done.promise
    if (delivery !== attempt) return
    if (!request || !firstMessage) return send(client, session.agent!.id, attempt, text, attachments)
    try {
      // No create can reach the service before another page can recover its exact receipt key.
      if (saved) await saved()
      if (delivery !== attempt) return
      let agent
      if (request.existing) agent = await client.invoke(methods.create, [request.existing])
      else {
        const result = await client.invoke(methods.createWorkspace, [request.workspace])
        if (result.error || !result.workspace || !result.agent) {
          throw { ...result, name: 'Error', message: result.error ?? '无法创建对话。' }
        }
        agent = result.agent
      }
      enter(client, agent, attempt)
    } catch (error) {
      if (delivery !== attempt) return
      const failure = remoteError(error)
      // The creation client can close without a connection code. Its receipt still belongs to the original key.
      const interrupted = failure.code === interruptedCode || failure.message === 'Daemon client closed'
      if (failure.code === 'oa:error.workspace-changed' && typeof failure.defaultDirectory === 'string') {
        const { source } = state.choices
        // Nothing was created. The folder is looked up again, and with it the way in.
        write({ first: read().composer.first.filter(item => !isSameSubmission(item, firstMessage)) })
        missingFolder(failure.defaultDirectory, source?.kind === 'directory' ? source.path : undefined, () => rejected(null, composer.text))
      } else if (interrupted || failure.message === 'agent_request_outcome_unknown' || failure.message === 'workspace_request_outcome_unknown') {
        if (interrupted) {
          write({ kept: read().composer.kept.map(row => row.id === attempt.id
            ? { ...row, failure: { name: failure.name, code: interruptedCode } } : row) })
        }
        unconfirmed(attempt)
        check()
      } else rejected(failure)
    }
  }
  return { submit, disconnected, releaseWaiting, check, isWanted, stopChecking }
}
