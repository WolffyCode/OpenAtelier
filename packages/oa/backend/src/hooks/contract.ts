/** The two points where backend plugins add something. `hooks/index.ts` implements it. */
import type {
  BeforeCreate, BeforeSend, CreateAgentRequestOptions, OutgoingMessage, PluginId,
} from '@openatelier/backend-contract'

/** Plugins run in the order they registered. Without any, a call waits for nothing. */
export interface Hooks {
  /** Whether no plugin registered. A call then goes on as it came. */
  readonly isEmpty: boolean
  /** @returns takes the plugin's function out again. */
  beforeCreate(plugin: PluginId, hook: BeforeCreate): () => void
  /** @returns takes the plugin's function out again. */
  beforeSend(plugin: PluginId, hook: BeforeSend): () => void
  /**
   * @param options - the conversation as asked for.
   * @param skip - plugins the user chose to go without.
   * @returns the conversation to create. Rejects with `oa/hook-failed` when a plugin fails or takes too long.
   */
  runBeforeCreate(options: CreateAgentRequestOptions, skip: readonly PluginId[]): Promise<CreateAgentRequestOptions>
  /**
   * @param message - what the user sends.
   * @param agentId - its conversation; undefined when the message creates it.
   * @returns the message to send, and the plugins that failed and were passed over.
   */
  runBeforeSend(
    message: OutgoingMessage, agentId: string | undefined,
  ): Promise<{ readonly message: OutgoingMessage; readonly failed: readonly PluginId[] }>
}
