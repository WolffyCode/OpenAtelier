/** What cards can do in one conversation: send as the user, open a file, open a page. */
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { Context } from '@deepseek-ai/cordis'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import type { ChatCardActions } from '../contract.ts'

/**
 * Bind the actions to a conversation.
 * @param ctx - window services.
 * @param sessionId - the conversation.
 * @returns its actions.
 */
export function cardActions(ctx: Context, sessionId: SessionId): ChatCardActions {
  return {
    projectContent(path, part, signal) {
      return ctx.agentSessions.projectContent(sessionId, path, part, signal)
    },
    async send(text) {
      const session = ctx.sessions.binding(sessionId)?.session
      if (session === undefined) return false
      const result = await session.prompt([{ type: 'text', text }], 'queue')
      return result.ok
    },
    openFile(path, line) {
      const address = fileAddressFor(sessionId, sessionDirectory(ctx.sessions, sessionId), path)
      ctx.sidebarRight.openResource(address, { origin: sessionId, ...line === undefined ? {} : { params: { line } } })
    },
    openUrl(url) {
      if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol)) return
      ctx.sidebarRight.openTab('browser', { origin: sessionId, params: { url } })
    },
  }
}
