import { methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, AgentStreamEvent } from '@openatelier/contracts-backend'
import type { ChatPart } from '../types.ts'
import { Timeline, pageOptions } from './pages.ts'

export function timeline(fail: (reason: unknown) => void, recover: (agent: AgentSnapshotPayload) => void): ChatPart<'timeline'> {
  return {
    initial: { pages: [], live: [], cursor: null, syncing: false, running: false, turn: null,
      older: { loading: false, error: null } },
    start({ read, write, backend }) {
      let observation: Timeline | undefined
      let needsAgent = false
      let olderTicket = 0
      const retired = new Set<string>()
      const rewinds = new Map<string, number>()
      const finished = new Set<string>()

      function snapshot(agent: AgentSnapshotPayload) {
        const { turn, turnId } = read().timeline
        const active = agent.activeTurn?.turnId
        const running = Boolean(active || agent.status === 'running' || agent.status === 'initializing' ||
          agent.nextTurnPending || agent.pendingPermissions.length)
        const same = running && turn?.type === 'turn_started' && turn.turnId === active
        write({ running, turnId: running ? active ?? turnId : undefined,
          turn: !same && (running || turn?.type === 'turn_started') ? null : turn })
      }

      function update(event: AgentStreamEvent) {
        const { turnId } = read().timeline
        switch (event.type) {
          case 'turn_started':
            if (event.turnId && finished.has(event.turnId)) return
            write({ running: true, turnId: event.turnId ?? turnId, turn: event })
            break
          case 'turn_completed':
          case 'turn_canceled':
          case 'turn_failed':
            if (event.turnId) {
              if (finished.has(event.turnId)) return
              finished.add(event.turnId)
              if (turnId && event.turnId !== turnId) return
            }
            write({ running: event.type !== 'turn_failed' && !!event.nextTurnPending, turnId: undefined, turn: event })
            break
          case 'permission_requested':
            write({ running: true })
        }
      }

      function resume(agentId: string, missing: boolean, current: boolean) {
        needsAgent = missing
        suspend()
        observation = new Timeline(agentId, backend()!, read().timeline, retired, rewinds, (window, page) => {
          if (needsAgent && page?.agent) recover(page.agent)
          if (page) needsAgent = false
          if (window.pages[0] !== read().timeline.pages[0] && read().timeline.older.loading) {
            olderTicket++
            write({ ...window, older: { loading: false, error: null } })
          } else write(window)
        }, fail)
        observation.resume(current)
      }

      function suspend() {
        olderTicket++
        observation?.clear()
        observation = undefined
        write({ syncing: false, older: { loading: false, error: null } })
      }

      async function loadOlder() {
        const client = backend()
        const { pages, older } = read().timeline
        const first = pages[0]
        if (!client || !observation || older.loading || !first?.hasOlder || !first.startCursor) return
        const ticket = ++olderTicket
        write({ older: { loading: true, error: null } })
        try {
          const options = { ...pageOptions, direction: 'before' as const, cursor: first.startCursor }
          while (ticket === olderTicket) {
            const page = await client[methods.fetch](first.agentId, options)
            if (ticket !== olderTicket) return
            if (page.error) throw new Error(page.error)
            if (page.epoch !== first.epoch || page.agentId !== first.agentId || page.reset || page.staleCursor) break
            if (observation.predatesRewind(page)) continue
            if (page.endCursor?.seq === first.startCursor.seq - 1) observation.prepend(page)
            break
          }
          if (ticket === olderTicket) write({ older: { loading: false, error: null } })
        } catch (error) {
          if (ticket === olderTicket) {
            write({ older: { loading: false, error: remoteError(error) } })
          }
        }
      }

      return {
        commands: { loadOlder }, snapshot,
        receive(item) {
          if (item.kind === 'snapshot') {
            const id = read().session.agent!.id
            resume(id, !item.value.agents?.[id], item.value.timelines?.[id] === 'current')
            return
          }
          const { value } = item
          if (value.type === 'agent_stream') {
            if (value.payload.event.type === 'timeline') observation?.append(value)
            else {
              needsAgent = false
              update(value.payload.event)
            }
          } else if (value.type === 'agent.timeline.rewind') observation?.append(value)
          else if (value.type === 'agent.timeline.replacement') observation?.reset(value.payload.epoch)
        },
        disconnected: suspend, refreshing: suspend, dispose: suspend,
      }
    },
  }
}
