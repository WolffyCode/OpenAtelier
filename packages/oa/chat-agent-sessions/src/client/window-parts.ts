/** What the registrations of the interface share. `index.ts` makes it; every folder registers its own with it. */
import type { Context } from '@deepseek-ai/cordis'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentEntry, AgentId, HostId } from '@openatelier/agent-contracts/public'
import type { ConversationPreferences } from '../settings.ts'
import type { AgentDrafts } from './directory/drafts.ts'
import type { Continuations } from './directory/origins.ts'
import type { MarkFacts } from './mark.tsx'
import type { BusyEnter } from './queue/busy-enter.ts'
import type { AgentRequests } from './requests.ts'
import type { ShowSession } from './service.ts'
import type { AgentSessions } from './source.ts'

/** The parts of one window. */
export interface WindowParts {
  /** Has the directory's Remote services beside those of the conversation interface. */
  readonly scope: Context
  readonly hostId: HostId
  readonly sessions: AgentSessions
  readonly drafts: AgentDrafts
  readonly continuations: Continuations
  readonly requests: AgentRequests
  readonly busyEnter: BusyEnter
  readonly preferences: ConfigForm<ConversationPreferences>
  /** Every agent that is there, in the Host's order. */
  readonly agents: SnapshotStore<readonly AgentEntry[]>
  /** The same with the ones the user removed. */
  readonly known: SnapshotStore<readonly AgentEntry[]>
  /** An agent of {@link known}. */
  readonly agentOf: (id: AgentId | undefined) => AgentEntry | undefined
  readonly markFacts: MarkFacts
  readonly translate: TranslateNS<'oaAgentSessions'>
  readonly translateMode: TranslateNS<'oaAgentModes'>
  readonly translateSwitch: TranslateNS<'oaAgentSwitches'>
  /** Brings a conversation to the user. */
  readonly show: ShowSession
  /** Says how {@link show} does it, until the disposer is called. */
  readonly showWith: (show: ShowSession) => () => void
}
