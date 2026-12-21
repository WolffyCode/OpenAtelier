/** One registry per embedded chat plugin. All backend imports are type-only. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { agentSource } from './agent-source.ts'
import { Recall } from './catalog.ts'
import { pickerCommands } from './commands.ts'
import { dshSource } from './dsh-source.ts'
import { ComposerSession } from './session.ts'
import type { ComposerModel } from './types.ts'
import { Surface } from './surface.ts'

/** A Session may have multiple editors, each with its own picker. */
export interface ComposerRegistry {
  open(binding: SessionBinding, instance: string): ComposerModel
  dispose(): void
}

/**
 * Share one selection owner per live Session binding, with no module-wide cache.
 * @param ctx - embedded chat plugin scope.
 * @returns registry owned by this plugin instance.
 */
export function createComposerRegistry(ctx: Context): ComposerRegistry {
  const sessions = new Map<SessionBinding, ComposerSession>()
  const recall = new Recall()
  /** The composer last mounted for a conversation, where a command's list opens. */
  const surfaces = new Map<SessionId, Surface>()
  const stopCommands = pickerCommands(ctx.agentSessions, id => surfaces.get(id))
  let disposed = false
  return {
    open(binding, instance) {
      if (disposed) throw new HarnessError('会话目录已关闭', 'OA_COMPOSER_DISPOSED')
      let session = sessions.get(binding)
      if (!session) {
        const isAgentSession = ctx.agentSessions.sessions.getSnapshot().has(binding.sessionId)
        session = new ComposerSession(isAgentSession ? agentSource(ctx, binding) : dshSource(ctx, binding), recall)
        sessions.set(binding, session)
        binding.ctx.effect(() => () => {
          sessions.get(binding)?.dispose()
          sessions.delete(binding)
          surfaces.delete(binding.sessionId)
        }, 'composer: release session')
      }
      const surface = new Surface(session, instance)
      surfaces.set(binding.sessionId, surface)
      return surface
    },
    dispose() {
      disposed = true
      stopCommands()
      for (const session of sessions.values()) session.dispose()
      sessions.clear()
    },
  }
}
