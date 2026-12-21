/** What the directory hands to every new conversation, and changing it. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ExtensionState, McpServerId, McpServerInput, PluginId, PluginPreview } from '@openatelier/agent-contracts/extensions'
import type { HostId } from '@openatelier/agent-contracts/public'
import { watch } from '../directory/follow.ts'
import { explained, type Translate } from '../errors.ts'
import type { AgentSessionsKey } from '../locales.ts'

/** What the settings page does, each rejecting with the reason in the user's words. */
export interface ExtensionActions {
  lookAgain(): void
  inspect(path: string): Promise<PluginPreview>
  /** Add a package as the user saw it, or take over what its directory holds now. */
  add(preview: PluginPreview): Promise<void>
  setPluginEnabled(id: PluginId, enabled: boolean): Promise<void>
  removePlugin(id: PluginId): Promise<void>
  saveServer(input: McpServerInput): Promise<void>
  removeServer(id: McpServerId): Promise<void>
  setInstructions(text: string): Promise<void>
}

/** The Host's extensions, undefined until it answered and where it has none. */
export class Extensions implements ExtensionActions {
  readonly state = createSnapshotStore<ExtensionState | undefined>(undefined)

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host the directory belongs to.
   * @param translate - copy of this package.
   */
  constructor(private readonly ctx: Context, private readonly hostId: HostId, private readonly translate: Translate) {}

  private stop: (() => Promise<void>) | undefined

  /** @returns stops following the Host's list. */
  follow(): () => Promise<void> {
    this.open()
    return async () => { await this.stop?.() }
  }

  /** Have the Host look at the plugins' directories again, which it does when the list is followed anew. */
  lookAgain(): void {
    const last = this.stop
    this.open()
    void last?.()
  }

  private open(): void {
    const { oaAgentExtensions } = this.ctx.remote
    this.stop = watch(this.ctx, 'agent extensions', signal => oaAgentExtensions.follow(this.hostId, signal), (state) => { this.state.set(state) })
  }

  inspect(path: string): Promise<PluginPreview> {
    return this.done(this.ctx.remote.oaAgentExtensions.inspectPlugin(this.hostId, path), 'extension.unreadable')
  }

  async add({ path, fingerprint }: PluginPreview): Promise<void> {
    await this.done(this.ctx.remote.oaAgentExtensions.addPlugin(this.hostId, path, fingerprint), 'extension.unreadable')
  }

  setPluginEnabled(id: PluginId, enabled: boolean): Promise<void> {
    return this.done(this.ctx.remote.oaAgentExtensions.setPluginEnabled(this.hostId, id, enabled))
  }

  removePlugin(id: PluginId): Promise<void> {
    return this.done(this.ctx.remote.oaAgentExtensions.removePlugin(this.hostId, id))
  }

  async saveServer(input: McpServerInput): Promise<void> {
    await this.done(this.ctx.remote.oaAgentExtensions.saveMcpServer(this.hostId, input), 'extension.badServer')
  }

  removeServer(id: McpServerId): Promise<void> {
    return this.done(this.ctx.remote.oaAgentExtensions.removeMcpServer(this.hostId, id))
  }

  setInstructions(text: string): Promise<void> {
    return this.done(this.ctx.remote.oaAgentExtensions.setInstructions(this.hostId, text))
  }

  /** @param invalid - what it means that the Host could not use what it was given. */
  private async done<T>(call: Promise<RemoteResult<T>>, invalid: AgentSessionsKey = 'error.invalid'): Promise<T> {
    const result = await call
    if (result.ok) return result.value
    const meanings: Partial<Record<string, AgentSessionsKey>> = { 'oa/invalid': invalid, 'oa/stale': 'extension.changed' }
    const { code, details } = result.error
    const key = meanings[code]
    if (key === undefined) throw explained(result.error, this.translate)
    // The Host's own reason, such as the file that cannot be read, is only there in English.
    const reason = 'reason' in details && typeof details.reason === 'string' ? `\n${details.reason}` : ''
    throw new RemoteError('session/source-refused', this.translate(key) + reason, {}, { cause: result.error })
  }
}
