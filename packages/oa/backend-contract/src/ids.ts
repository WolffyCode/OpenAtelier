/** Ids that cross from one part of OpenAtelier to another. Conversations go by Paseo's own `agentId`, a plain string. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** One computer that runs a backend service. */
export type HostId = Branded<'openatelier.hostId'>

/** A plugin of the interface or the backend. The backend reads it from the plugin's context; no plugin states its own. */
export type PluginId = Branded<'openatelier.contributorPluginId'>
