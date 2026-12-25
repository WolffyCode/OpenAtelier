/**
 * Host half of the pages of agent roles and presets: tells which role a new conversation would begin with, and forgets what
 * was set for a CLI or model provider once it is removed.
 * @module @openatelier/settings-roles
 */
import { Service, type Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@openatelier/agent-directory'
import type { HostId } from '@openatelier/agent-contracts/public'
import { isUnassignedWorkspace } from '@openatelier/chat-composer-model/unassigned-workspace'
import type {} from '@openatelier/settings-models'
import { Presets } from './host/presets.ts'
import type { PresetState } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Who begins with which agent role on this Host. */
    oaRolePresets: RolePresetService
  }
}

/** The presets as windows reach them. Changing them is `ctx.oaAgentRoles`'s. */
export default class RolePresetService extends TypertRemoteService {
  static inject = ['oaHostSource', 'oaAgentDirectory', 'oaRoleLibrary', 'oaModels', 'workspaceRegistry']

  private readonly presets: Presets

  /** @param ctx - deployment context. */
  constructor(ctx: Context) {
    super(ctx, 'oaRolePresets')
    const hostId = ctx.oaHostSource.local().id
    this.presets = new Presets({
      library: ctx.oaRoleLibrary, models: signal => ctx.oaModels.follow(hostId, signal),
      sessions: signal => ctx.oaAgentDirectory.index.follow({ hostId }, signal),
      unassigned: () => ctx.workspaceRegistry.list().filter(isUnassignedWorkspace).map(({ path }) => path),
    })
  }

  protected [Service.init](): void {
    this.ctx.effect(() => {
      const ending = new AbortController()
      const forgetting = this.presets.forgetRemoved(ending.signal).catch((error: unknown) => {
        this.ctx.logger.warn('settings-roles: what is set for a removed CLI is kept from now on', error)
      })
      return async () => {
        ending.abort()
        await forgetting
      }
    }, 'settings-roles: removed CLIs')
  }

  /**
   * Follow who begins with which role.
   * @param hostId - the Host.
   * @param signal - ends it.
   * @returns everything, now and after each change.
   */
  @Remote({ mode: 'stream' })
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<PresetState> {
    if (this.ctx.oaHostSource.local().id !== hostId) throw new RemoteError('gateway/bad-request', 'presets: there is no such Host', {})
    return this.presets.follow(signal)
  }

  /**
   * Read again what the repositories bring; whoever follows is told when that changed.
   * @param hostId - the Host.
   */
  @Remote
  look(hostId: HostId): void {
    if (this.ctx.oaHostSource.local().id !== hostId) throw new RemoteError('gateway/bad-request', 'presets: there is no such Host', {})
    this.presets.look()
  }
}
