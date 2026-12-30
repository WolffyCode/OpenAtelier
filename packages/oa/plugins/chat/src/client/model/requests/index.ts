import { editForm, isDismissal, questionResponse, readForm, withoutSecrets } from './question.ts'
import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest, AgentPermissionResponse, AgentSnapshotPayload, RemoteError } from '@openatelier/contracts-backend'
import type { ChatPart, PermissionResult } from '../types.ts'

function without<T>(record: Readonly<Record<string, T>>, key: string) {
  const { [key]: removed, ...rest } = record
  return rest
}

/** Counted from the click. The backend starts its own only once it has the answer, which may never arrive. */
const answerLimit = 15_000

// The native service returns these rejections without a distinct error code.
export function overtaken(error: RemoteError | undefined) {
  return !!error && /already being submitted|No pending .*permission/i.test(error.message)
}

type Attempt = { id: string; timer: ReturnType<typeof setTimeout> }

function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function requests(settle: () => (apply: () => void) => void): ChatPart<'requests'> {
  return {
    initial: { forms: new Map(), pending: [], submitting: {}, failures: {}, result: null },
    start({ read, write, api }) {
      const resolved = new Map<string, Attempt | undefined>()
      // Only the latest click owns the shared notice. Each card owns its own submission.
      let latest: Attempt | undefined
      let turnId: string | undefined
      let generation = 0
      /** The submission in flight for each request, with the timer that gives up on it. */
      const attempts = new Map<string, Attempt>()

      function finish(requestId: string, attempt = attempts.get(requestId)) {
        if (attempt === undefined || attempts.get(requestId) !== attempt) return false
        clearTimeout(attempt.timer)
        return attempts.delete(requestId)
      }

      function clear() {
        latest = undefined
        const { result, failures, pending } = read().requests
        const active = Object.entries(failures).filter(([id]) => pending.some(request => request.id === id))
        if (result || active.length !== Object.keys(failures).length) write({ result: null, failures: Object.fromEntries(active) })
        for (const id of resolved.keys()) resolved.set(id, undefined)
      }

      function replace(incoming: readonly AgentPermissionRequest[], reset: boolean) {
        const state = read().requests
        const known = new Map(state.pending.map(item => [item.id, item]))
        // Snapshots repeat every request. Keep an unchanged one so its card is not rebuilt under the user's typing.
        const pending = incoming.map((request) => {
          const previous = known.get(request.id)
          return equal(previous, request) ? previous! : request
        })
        const ids = new Set(pending.map(item => item.id))
        const keep = (key: string) => ids.has(key)
        for (const id of attempts.keys()) if (!keep(id)) finish(id)
        const submitting = Object.fromEntries(Object.entries(state.submitting).filter(([key]) => keep(key)))
        const failures = Object.fromEntries(Object.entries(state.failures).filter(([key, error]) =>
          keep(key) || (!reset && overtaken(error))))
        const forms = new Map(state.forms)
        for (const key of forms.keys()) if (!keep(key)) forms.delete(key)
        for (const request of pending) {
          const sameQuestions = known.has(request.id) && equal(known.get(request.id)!.input, request.input)
          if (request.kind !== 'question') {
            forms.delete(request.id)
            continue
          }
          if (forms.has(request.id) && sameQuestions) continue
          const form = readForm(request.input)
          if (form) forms.set(request.id, form)
          else forms.delete(request.id)
        }
        if (reset) latest = undefined
        write({ forms, pending, submitting, failures, result: reset ? null : state.result })
      }

      function snapshot(agent: AgentSnapshotPayload) {
        const { timeline, requests } = read()
        const changed = !!timeline.turnId && timeline.turnId !== turnId
        turnId = timeline.turnId
        const pending = agent.pendingPermissions
        resolved.clear()
        const added = pending.some(item => !requests.pending.some(previous => previous.id === item.id))
        replace(pending, added || (changed && !pending.some(item => item.id === latest?.id)))
      }

      function resolve(result: PermissionResult, receipt = false) {
        const { requestId, resolution } = result
        const state = read().requests
        // The answers can hold a secret and nothing shows them again.
        const kind = state.pending.find(item => item.id === requestId)?.kind ?? state.resultKind
        const isQuestion = kind === 'question'
        const shown = isQuestion ? { ...result, resolution: { behavior: resolution.behavior } } : result
        const current = requestId === latest?.id &&
          (!state.result || (receipt && state.result.resolution.behavior === resolution.behavior))
        if (!current && !state.pending.some(item => item.id === requestId)) return
        resolved.set(requestId, attempts.get(requestId))
        finish(requestId)
        // A native decision describes the winner. Keep the losing window's own rejection visible.
        const failures = overtaken(state.failures[requestId]) ? state.failures : without(state.failures, requestId)
        const forms = new Map(state.forms)
        forms.delete(requestId)
        write({ forms, pending: state.pending.filter(item => item.id !== requestId),
          submitting: without(state.submitting, requestId), failures,
          ...(current && { result: shown, resultKind: kind, dismissed: isQuestion && isDismissal(result) }) })
      }

      function editQuestion(requestId: string, action: Parameters<typeof editForm>[1]) {
        const { requests } = read()
        const form = requests.forms.get(requestId)
        if (!form || Object.hasOwn(requests.submitting, requestId)) return
        write({ forms: new Map(requests.forms).set(requestId, editForm(form, action)) })
      }

      async function answerQuestion(requestId: string, dismiss = false) {
        const { pending, forms } = read().requests
        const request = pending.find(item => item.id === requestId)
        if (request?.kind !== 'question') return
        const response = questionResponse(request, forms.get(requestId), dismiss)
        if (response) await respond(requestId, response)
      }

      /** Let the user submit again. What they filled in stays. */
      function giveUp(requestId: string, error: RemoteError) {
        const { submitting, failures, forms } = read().requests
        write({ submitting: without(submitting, requestId),
          failures: { ...failures, [requestId]: withoutSecrets(error, forms.get(requestId)) } })
      }

      async function respond(requestId: string, response: AgentPermissionResponse) {
        const client = api()
        const { requests, session, composer } = read()
        const request = requests.pending.find(item => item.id === requestId)
        if (!client || !session.agent || composer.stopping || Object.hasOwn(requests.submitting, requestId) || !request) return
        if (request.kind === 'question' && !requests.forms.has(requestId)) return
        const agentId = session.agent.id
        const owner = generation
        const complete = settle()
        const timer = setTimeout(() => {
          if (attempts.get(requestId) === attempt) giveUp(requestId, remoteError(new BackendError('oa:error.timeout')))
        }, answerLimit)
        const attempt = { id: requestId, timer }
        latest = attempt
        attempts.set(requestId, attempt)
        write({ resultKind: request.kind, submitting: { ...requests.submitting, [requestId]: true }, result: null,
          failures: without(requests.failures, requestId) })
        if (generation !== owner) return
        try {
          const result = await client.invoke(methods.respond, [agentId, requestId, response])
          if (owner !== generation) return
          if (result.agentId !== agentId || result.requestId !== requestId) throw new BackendError('oa:error.conflict')
          complete(() => {
            // A receipt after a timeout is still useful until this request is submitted again.
            if (attempts.get(requestId) === attempt || latest === attempt) resolve(result, true)
          })
        } catch (error) {
          // A delayed failure must not release a retry or overwrite a newer snapshot.
          complete(() => {
            const state = read().requests
            const reason = remoteError(error)
            if (finish(requestId, attempt) && Object.hasOwn(state.submitting, requestId)) {
              giveUp(requestId, reason)
            } else if (overtaken(reason) && (resolved.get(requestId) === attempt ||
              (latest === attempt && !state.pending.some(item => item.id === requestId)))) {
              const failure = withoutSecrets(reason, requests.forms.get(requestId))
              write({ failures: { ...state.failures, [requestId]: failure } })
            }
          })
        }
      }

      function stopTimers() {
        for (const attempt of attempts.values()) clearTimeout(attempt.timer)
        attempts.clear()
      }

      return {
        commands: { respond, answerQuestion, editQuestion }, snapshot, sent: clear, dispose: stopTimers,
        disconnected(error) {
          generation++
          stopTimers()
          const { failures, submitting } = read().requests
          const changed = { ...failures }
          for (const key of Object.keys(submitting)) changed[key] = error
          write({ submitting: {}, failures: changed })
        },
        receive(item) {
          if (item.kind !== 'update' || item.value.type !== 'agent_stream') return
          const { event, agentId } = item.value.payload
          const { requests, timeline } = read()
          if (event.type === 'permission_requested') {
            const { request } = event
            if (resolved.has(request.id) || requests.pending.some(old => old.id === request.id)) return
            replace([...requests.pending, request], true)
          } else if (event.type === 'permission_resolved') {
            resolve({ agentId, requestId: event.requestId, resolution: event.resolution })
          } else if (timeline.turn === event) {
            if (event.type === 'turn_started' && (!turnId || timeline.turnId !== turnId)) clear()
            turnId = timeline.turnId
          }
        },
      }
    },
  }
}
