/**
 * What the composer needs of the agent directory: the agents to choose from, the agent Sessions there are, and the
 * agent chosen for a conversation not started yet.
 * @module @openatelier/chat-agent-sessions/client/service
 */
import type { AgentsService } from './directory/agents-service.ts'
import type { DraftsService } from './directory/drafts-service.ts'
import type { SessionsService } from './directory/sessions-service.ts'
import type { ActivityService } from './history/activity-service.ts'
import type { PlansService } from './permission/plans-service.ts'
import type { SendingService } from './send/sending-service.ts'
import type { SettingsService } from './settings/settings-service.ts'

export type * from './directory/drafts-service.ts'
export type * from './directory/sessions-service.ts'
export type * from './history/activity-service.ts'
export type * from './permission/plans-service.ts'
export type * from './send/sending-service.ts'
export type * from './settings/settings-service.ts'

/** `ctx.agentSessions`. Each part is with its subject. */
export interface AgentSessionsService extends
  AgentsService, SessionsService, PlansService, SendingService, DraftsService, SettingsService, ActivityService {}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The agent directory as the conversation interface sees it, provided by `@openatelier/chat-agent-sessions`. */
    agentSessions: AgentSessionsService
  }
}

export { storedMap, storeMap } from './stored.ts'
export { DetachConfirmation } from './DetachConfirmation.tsx'
export { detachWords } from './detach-words.ts'
