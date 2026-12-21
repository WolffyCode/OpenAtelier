/** Commands after `/` that act on the cards conversations are shown in. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { CanvasSessions } from './sessions.ts'

/**
 * Carry out opening, finding and closing conversations.
 * @param ctx - the chat plugin scope.
 * @param sessions - the conversations on the canvas.
 * @returns the disposer.
 */
export function chatCommands(ctx: Context, sessions: CanvasSessions): () => void {
  const { agentSessions, search, canvas } = ctx
  const stops = [
    agentSessions.onCommand('new-session', async (session) => {
      const started = agentSessions.sessions.getSnapshot().get(session)
      const created = await sessions.createBlank(session)
      if (created === undefined || started === undefined) return
      // The new conversation goes on with the same agent and settings.
      const { agentId, supplierId, modelId, modeId } = started
      agentSessions.choose(created, {
        agentId, ...supplierId === undefined ? {} : { supplierId }, ...modelId === undefined ? {} : { modelId },
        ...modeId === undefined ? {} : { modeId },
      })
    }),
    agentSessions.onCommand('resume', () => { if (!search.isOpen.getSnapshot()) search.toggle() }),
    agentSessions.onCommand('close', async (session) => {
      const tab = sessions.openSessions.getSnapshot().get(session)
      if (tab !== undefined) await canvas.close(tab)
    }),
  ]
  return () => { for (const stop of stops) stop() }
}
