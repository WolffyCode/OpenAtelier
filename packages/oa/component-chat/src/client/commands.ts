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
      const active = agentSessions.sessions.getSnapshot().has(session)
      const created = await sessions.clearConversation(session)
      if (created !== undefined && active) await agentSessions.setArchived(session, true)
    }),
    agentSessions.onCommand('resume', () => { if (!search.isOpen.getSnapshot()) search.toggle() }),
    agentSessions.onCommand('close', async (session) => {
      const tab = sessions.openSessions.getSnapshot().get(session)
      const active = agentSessions.sessions.getSnapshot().has(session)
      if (tab !== undefined) await canvas.close(tab)
      if (active) await agentSessions.setArchived(session, true)
    }),
  ]
  return () => { for (const stop of stops) stop() }
}
