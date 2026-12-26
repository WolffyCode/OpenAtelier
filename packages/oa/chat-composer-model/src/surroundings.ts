/** What the composer shows of a conversation whichever agent it runs with: its phase, its place and its draft. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/hosts/client/contract'
import type { Facts } from './session.ts'
import type { Phase } from './types.ts'

/** The facts every conversation has. */
export type SharedFacts = Pick<
  Facts, 'phase' | 'places' | 'busy' | 'draft' | 'attachments' | 'enterKeys' | 'blocked' | 'isCommandRunning' | 'isStarting'
>

/** Reads and follows {@link SharedFacts} of one Session. */
export interface Surroundings {
  /**
   * @param directory - set for a Session no workspace lists, which belongs to the project at that path.
   * @param further - other directories it may work in.
   */
  read(directory?: string, further?: readonly string[]): SharedFacts
  /** @returns the disposer of every subscription. */
  subscribe(listener: () => void): () => void
  setDraft(text: string, instance: string): void
  /** Whether it is read and nobody is at work in it, so that it is for the user to go on. False while the Host is away. */
  isAtRest(): boolean
}

/**
 * Bind the shared facts of one Session.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session.
 * @returns its reader.
 */
export function surroundingsOf(ctx: Context, binding: SessionBinding): Surroundings {
  const { sessionId, session } = binding
  const input = ctx.conversation.input.for(binding.ctx)
  const { busyEnter, modEnter } = ctx.agentSessions
  const block = ctx.conversation.blocks.storeFor(sessionId)
  const statuses = ctx.uiSession.sessionStatus
  const workspaces = ctx.workspaces.list
  const { commandsRunning } = ctx.sessionSources
  const { hosts, hostStatus: links } = ctx
  const phaseNow = (): Phase => {
    const status = statuses.getSnapshot().get(sessionId)
    const snapshot = session.getSnapshot()
    if (status?.pendingInteraction) return 'awaiting'
    if (status?.running ?? snapshot.running) return 'running'
    return snapshot.blank ? 'draft' : 'idle'
  }
  return {
    isAtRest() {
      const { openState, awaitingFirstTurn } = session.getSnapshot()
      const isOnline = links.of(hosts.local)?.status.getSnapshot().state === 'connected'
      const phase = phaseNow()
      const isSending = input.state.getSnapshot().phase === 'sending' || awaitingFirstTurn
      return isOnline && openState === 'open' && !isSending && (phase === 'idle' || phase === 'draft')
    },
    read(directory, further = []) {
      const snapshot = session.getSnapshot()
      const draft = input.state.getSnapshot()
      const phase = phaseNow()
      const computers = hosts.list.getSnapshot().map(host => ({
        id: host.id, name: host.name, isLocal: host.id === hosts.local,
        online: links.of(host.id)?.status.getSnapshot().state === 'connected',
      }))
      return {
        phase, busy: draft.phase !== 'plain' && draft.phase !== 'claimed',
        draft: draft.draft, attachments: draft.attachmentIds.length > 0, enterKeys: ctx.agentSessions.enterKeys(phase === 'awaiting'),
        isStarting: draft.phase === 'sending' && (snapshot.blank || snapshot.awaitingFirstTurn),
        isCommandRunning: commandsRunning.getSnapshot().has(sessionId),
        blocked: !!block.getSnapshot() || snapshot.removed || snapshot.openState === 'error',
        places: {
          sessionId, hostId: hosts.local, hosts: computers, workspaces: workspaces.getSnapshot().items,
          ...directory === undefined ? {} : { directory }, ...further.length === 0 ? {} : { further },
        },
      }
    },
    subscribe(listener) {
      let linkStops: (() => void)[] = []
      const followLinks = () => {
        for (const stop of linkStops) stop()
        linkStops = hosts.list.getSnapshot().flatMap((host) => {
          const link = links.of(host.id)
          return link ? [link.status.subscribe(listener)] : []
        })
      }
      followLinks()
      const stops = [
        ...[session, input.state, busyEnter, modEnter, block, statuses, workspaces, commandsRunning]
          .map(store => store.subscribe(listener)),
        hosts.list.subscribe(() => { followLinks(); listener() }),
      ]
      return () => { for (const stop of [...linkStops, ...stops]) stop() }
    },
    setDraft(text, instance) {
      input.setDraft(text)
      input.focus(instance)
    },
  }
}
