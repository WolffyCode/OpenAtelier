import { methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, AgentStreamEvent, FetchAgentTimelinePayload } from '@openatelier/contracts-backend'
import type { ChatPart } from '../types.ts'
import { Timeline, pageOptions } from './pages.ts'

export function timeline(recover: (agent: AgentSnapshotPayload) => void,
  accept: (page: FetchAgentTimelinePayload, commit: () => void) => void): ChatPart<'timeline'> {
  return {
    initial: { pages: [], live: [], cursor: null, syncing: false, error: null, running: false, turn: null, ended: {},
      older: { loading: false, error: null } },
    start({ read, write, api }) {
      let observation: Timeline | undefined
      let needsAgent = false
      let olderTicket = 0
      const retired = new Set<string>()
      const rewinds = new Map<string, number>()

      function snapshot(agent: AgentSnapshotPayload) {
        const { turn, turnId } = read().timeline
        const active = agent.activeTurn?.turnId
        const running = Boolean(active || agent.status === 'running' || agent.status === 'initializing' ||
          agent.nextTurnPending)
        const same = running && turn?.type === 'turn_started' && turn.turnId === active
        write({ running, turnId: running ? active ?? turnId : undefined,
          turn: !same && (running || turn?.type === 'turn_started') ? null : turn })
      }

      function update(event: AgentStreamEvent) {
        const { turnId, ended } = read().timeline
        switch (event.type) {
          case 'turn_started':
            if (event.turnId && ended[event.turnId]) return
            write({ running: true, turnId: event.turnId ?? turnId, turn: event })
            break
          case 'turn_completed':
          case 'turn_canceled':
          case 'turn_failed':
            if (event.turnId) {
              if (ended[event.turnId]) return
              write({ ended: { ...ended, [event.turnId]: event } })
              if (turnId && event.turnId !== turnId) return
            }
            write({ running: event.type !== 'turn_failed' && !!event.nextTurnPending, turnId: undefined, turn: event })
            break
          case 'permission_requested': {
            // A plan is offered as its turn ends. Waiting for that answer is not running, and nothing would end it.
            const { turn } = read().timeline
            if (!turn || turn.type === 'turn_started') write({ running: true })
          }
        }
      }

      function resume(agentId: string, missing: boolean, current: boolean) {
        needsAgent = missing
        // A second snapshot on the same stream does not retire the in-flight read or its gap buffer.
        observation ??= new Timeline(agentId, api()!, read().timeline, retired, rewinds, (window, page) => {
          function publish() {
            if (window.pages[0] !== read().timeline.pages[0] && read().timeline.older.loading) {
              olderTicket++
              write({ ...window, older: { loading: false, error: null } })
            } else write(window)
          }
          if (!page) return publish()
          accept(page, () => {
            if (needsAgent && page.agent) recover(page.agent)
            needsAgent = false
            publish()
          })
        })
        observation.resume(current)
      }

      function suspend() {
        olderTicket++
        observation?.clear()
        observation = undefined
        write({ syncing: false, error: null, older: { loading: false, error: null } })
      }

      async function loadOlder() {
        const client = api()
        const { pages, older } = read().timeline
        const first = pages[0]
        if (!client || !observation || older.loading || !first?.hasOlder || !first.startCursor) return
        const ticket = ++olderTicket
        write({ older: { loading: true, error: null } })
        try {
          const options = { ...pageOptions, direction: 'before' as const, cursor: first.startCursor }
          while (ticket === olderTicket) {
            const page = await client.invoke(methods.fetch, [first.agentId, options])
            if (ticket !== olderTicket) return
            if (page.error) throw new Error(page.error)
            if (page.epoch !== first.epoch || page.agentId !== first.agentId || page.reset || page.staleCursor) break
            if (observation.predatesRewind(page)) continue
            if (page.endCursor?.seq === first.startCursor.seq - 1) {
              const active = observation
              accept(page, () => active.prepend(page))
            }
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
        commands: {
          loadOlder,
          async retry() {
            const { error, syncing } = read().timeline
            if (error && !syncing) await observation?.resume()
          },
        },
        snapshot,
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
