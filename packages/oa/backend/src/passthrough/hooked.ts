/** Where the calls that pass a hook keep what the hooks may change. */
import type {
  CreateAgentRequestOptions, CreateWorkspaceRequestOptions, OutgoingMessage, PluginId, SendMessageOptions, SwitchAgentProviderOptions,
} from '@openatelier/backend-contract'
import type { Hooks } from '../hooks/contract.ts'

type HookedMethod = 'createAgent' | 'sendAgentMessage' | 'switchAgentProvider' | 'createWorkspace'
type RunHooks = (hooks: Hooks, args: readonly unknown[], skip: readonly PluginId[], tellFailed: TellFailed) => Promise<readonly unknown[]>
/** Hears of plugins whose part a message went without. */
export type TellFailed = (plugins: readonly PluginId[]) => void

/** The hooks speak of attachments as a list, and Paseo leaves an empty one out. */
function attachmentsOf({ attachments }: OutgoingMessage): Pick<SendMessageOptions, 'attachments'> {
  return attachments.length === 0 ? {} : { attachments: [...attachments] }
}

async function messageBeforeSend(
  hooks: Hooks, message: OutgoingMessage, agentId: string | undefined, tellFailed: TellFailed,
): Promise<OutgoingMessage> {
  const sent = await hooks.runBeforeSend(message, agentId)
  if (sent.failed.length > 0) tellFailed(sent.failed)
  return sent.message
}

async function creation(
  hooks: Hooks, options: CreateAgentRequestOptions, skip: readonly PluginId[], tellFailed: TellFailed,
): Promise<CreateAgentRequestOptions> {
  const created = await hooks.runBeforeCreate(options, skip)
  const { initialPrompt, attachments, ...rest } = created
  if (initialPrompt === undefined) return created
  const message = await messageBeforeSend(hooks, { text: initialPrompt, attachments: attachments ?? [] }, undefined, tellFailed)
  return { ...rest, initialPrompt: message.text, ...attachmentsOf(message) }
}

/** The calls whose rows name hooks, by the method they go to. */
export const hookedCalls: Readonly<Record<HookedMethod, RunHooks>> = {
  async createAgent(hooks, args, skip, tellFailed) {
    const [options, ...rest] = args as [CreateAgentRequestOptions, ...unknown[]]
    return [await creation(hooks, options, skip, tellFailed), ...rest]
  },
  async createWorkspace(hooks, args, skip, tellFailed) {
    const [input, ...rest] = args as [CreateWorkspaceRequestOptions, ...unknown[]]
    if (input.agent === undefined) return args
    return [{ ...input, agent: await creation(hooks, input.agent, skip, tellFailed) }, ...rest]
  },
  async sendAgentMessage(hooks, args, _skip, tellFailed) {
    const [agentId, text, options] = args as [string, string, SendMessageOptions | undefined]
    const { attachments, ...rest } = options ?? {}
    const message = await messageBeforeSend(hooks, { text, attachments: attachments ?? [] }, agentId, tellFailed)
    return [agentId, message.text, { ...rest, ...attachmentsOf(message) }]
  },
  async switchAgentProvider(hooks, args, skip, tellFailed) {
    const [agentId, options] = args as [string, SwitchAgentProviderOptions]
    // Paseo takes the prompt and the MCP servers along itself, so only what the new provider is told is asked for.
    const { text, attachments, ...rest } = options
    const { model: _model, modeId: _modeId, thinkingOptionId: _strength, ...target } = rest
    const { provider, providerOptions } = await hooks.runBeforeCreate(target, skip)
    const message = await messageBeforeSend(hooks, { text, attachments: attachments ?? [] }, agentId, tellFailed)
    const chosen = { provider: provider ?? options.provider, ...providerOptions === undefined ? {} : { providerOptions } }
    return [agentId, { ...rest, ...chosen, text: message.text, ...attachmentsOf(message) }]
  },
}
