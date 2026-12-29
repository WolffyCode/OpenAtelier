import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest, AgentPermissionResponse, AgentSnapshotPayload } from '@openatelier/contracts-backend'
import type { ChatPart, PermissionResult } from '../types.ts'

function without<T>(record: Readonly<Record<string, T>>, key: string) {
  const { [key]: removed, ...rest } = record
  return rest
}

export function requests(settle: () => (apply: () => void) => void): ChatPart<'requests'> & { sent(): void } {
  let clear: () => void
  return {
    sent() { clear() },
    initial: { pending: [], submitting: {}, failures: {}, result: null },
    start({ read, write, backend }) {
      const resolved = new Set<string>()
      let latest: string | undefined
      let turnId: string | undefined
      let generation = 0

      clear = () => {
        latest = undefined
        if (read().requests.result) write({ result: null })
      }

      function replace(pending: readonly AgentPermissionRequest[], reset: boolean) {
        const state = read().requests
        const keep = (key: string) => pending.some(item => item.id === key)
        const submitting = Object.fromEntries(Object.entries(state.submitting).filter(([key]) => keep(key)))
        const failures = Object.fromEntries(Object.entries(state.failures).filter(([key]) => keep(key)))
        if (reset) latest = undefined
        write({ pending, submitting, failures, result: reset ? null : state.result })
      }

      function endTurn() {
        for (const item of read().requests.pending) resolved.add(item.id)
        replace([], false)
      }

      function snapshot(agent: AgentSnapshotPayload) {
        const { timeline, requests } = read()
        const changed = !!timeline.turnId && timeline.turnId !== turnId
        if (changed && turnId) endTurn()
        turnId = timeline.turnId
        const pending = agent.pendingPermissions.filter(item => !resolved.has(item.id))
        const added = pending.some(item => !requests.pending.some(previous => previous.id === item.id))
        replace(pending, added || (changed && !pending.some(item => item.id === latest)))
      }

      function resolve(result: PermissionResult, receipt = false) {
        const { requestId } = result
        const state = read().requests
        const current = requestId === latest &&
          (!state.result || (receipt && state.result.resolution.behavior === result.resolution.behavior))
        if (!current && !state.pending.some(item => item.id === requestId)) return
        resolved.add(requestId)
        write({ pending: state.pending.filter(item => item.id !== requestId),
          submitting: without(state.submitting, requestId), failures: without(state.failures, requestId),
          ...(current && { result }) })
      }

      async function respond(requestId: string, response: AgentPermissionResponse) {
        const client = backend()
        const { requests, session, composer } = read()
        if (!client || !session.agent || composer.stopping || Object.hasOwn(requests.submitting, requestId) ||
          !requests.pending.some(item => item.id === requestId)) return
        const agentId = session.agent.id
        const owner = generation
        const complete = settle()
        latest = requestId
        write({ submitting: { ...requests.submitting, [requestId]: true }, result: null,
          failures: without(requests.failures, requestId) })
        if (generation !== owner) return
        try {
          const result = await client[methods.respond](agentId, requestId, response)
          if (owner !== generation) return
          if (result.agentId !== agentId || result.requestId !== requestId) throw new BackendError('oa:error.conflict')
          complete(() => resolve(result, true))
        } catch (error) {
          complete(() => {
            const { submitting, failures } = read().requests
            if (owner !== generation || !Object.hasOwn(submitting, requestId)) return
            write({ submitting: without(submitting, requestId), failures: { ...failures, [requestId]: remoteError(error) } })
          })
        }
      }

      return {
        commands: { respond }, snapshot,
        disconnected() {
          generation++
          const { failures, submitting } = read().requests
          const changed = { ...failures }
          for (const key of Object.keys(submitting)) changed[key] = remoteError(new BackendError('oa:error.unconfirmed'))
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
            if (event.type === 'turn_started') {
              if (turnId && timeline.turnId !== turnId) endTurn()
              if (!turnId || timeline.turnId !== turnId) replace(read().requests.pending, true)
            } else endTurn()
            turnId = timeline.turnId
          }
        },
      }
    },
  }
}
