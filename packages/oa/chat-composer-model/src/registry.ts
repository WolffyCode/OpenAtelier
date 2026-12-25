/** One registry per embedded chat plugin. All backend imports are type-only. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { cliSettingsPage, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { agentSource } from './agent-source.ts'
import { Recall } from './catalog.ts'
import { carrySettings, resetSettings, type LostSetting } from './carry.ts'
import { pickerCommands } from './commands.ts'
import type { LastListed } from './dsh-catalog.ts'
import { dshSource } from './dsh-source.ts'
import type { Hold } from './hold.ts'
import { ComposerSession } from './session.ts'
import type { ComposerModel } from './types.ts'
import { Surface } from './surface.ts'

/** A Session may have multiple editors, each with its own picker. */
export interface ComposerRegistry {
  /** What keeps the conversations that are shown from being talked in; one that nothing keeps is not in it. */
  readonly holds: HostObservable<ReadonlyMap<SessionId, Hold>>
  open(binding: SessionBinding, instance: string): ComposerModel
  /**
   * Lock a blank conversation while its directory changes: nothing can be set or sent, its text can still be typed.
   * @param session - the conversation.
   * @param reason - what the user reads meanwhile.
   * @returns what unlocks it again; undefined when a setting, command or message of it is still under way.
   */
  lockForDirectory(session: SessionId, reason: string): (() => void) | undefined
  /**
   * Set a blank conversation to everything another one is set to.
   * @param from - the conversation the user set, retained by the caller.
   * @param to - the one that takes its place, retained by the caller.
   * @returns what the other one does not have in the end; empty when it has everything.
   */
  carry(from: SessionId, to: SessionId): Promise<readonly LostSetting[]>
  /**
   * Set a blank conversation used before back to what a new one has.
   * @param session - the conversation.
   * @returns whether it has all of that, read back from it.
   */
  reset(session: SessionId): Promise<boolean>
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
  const lastListed: LastListed = new Map()
  /** The composers mounted for a conversation: a command's list opens in the last of them. */
  const surfaces = new Map<SessionId, readonly Surface[]>()
  const stopCommands = pickerCommands(ctx.agentSessions, id => surfaces.get(id)?.at(-1))
  const holds = createSnapshotStore<ReadonlyMap<SessionId, Hold>>(new Map())
  const noteHold = (id: SessionId, hold: Hold | undefined): void => {
    const known = holds.getSnapshot()
    if (JSON.stringify(known.get(id)) === JSON.stringify(hold)) return
    const next = new Map(known)
    if (hold === undefined) next.delete(id)
    else next.set(id, hold)
    holds.set(next)
  }
  let disposed = false
  const openCliSettings = (cliId: string): void => {
    const settings = ctx.get('settingsPanel')
    const page = cliSettingsPage(cliId)
    settings?.open(settings.hasPage(page) ? page : SETTINGS_PAGES.models)
  }
  return {
    holds,
    open(binding, instance) {
      if (disposed) throw new HarnessError('对话目录已关闭', 'OA_COMPOSER_DISPOSED')
      let session = sessions.get(binding)
      if (!session) {
        const isAgentSession = ctx.agentSessions.sessions.getSnapshot().has(binding.sessionId)
        const made = new ComposerSession(isAgentSession ? agentSource(ctx, binding) : dshSource(ctx, binding, lastListed), recall)
        session = made
        sessions.set(binding, made)
        made.subscribe(() => { noteHold(binding.sessionId, made.hold) })
        noteHold(binding.sessionId, made.hold)
        binding.ctx.effect(() => () => {
          sessions.get(binding)?.dispose()
          sessions.delete(binding)
          surfaces.delete(binding.sessionId)
          noteHold(binding.sessionId, undefined)
        }, 'composer: release session')
      }
      const { sessionId } = binding
      const surface = new Surface(session, instance, openCliSettings, () => {
        surfaces.set(sessionId, (surfaces.get(sessionId) ?? []).filter(other => other !== surface))
      })
      surfaces.set(sessionId, [...surfaces.get(sessionId) ?? [], surface])
      return surface
    },
    lockForDirectory(session, reason) {
      const binding = ctx.sessions.binding(session)
      const unlock = binding === undefined ? undefined : sessions.get(binding)?.lockForDirectory()
      if (unlock === undefined) return undefined
      ctx.conversation.blocks.set(session, { reason, acceptsText: true })
      return () => {
        ctx.conversation.blocks.set(session, undefined)
        unlock()
      }
    },
    carry: (from, to) => carrySettings(ctx, from, to),
    reset: session => resetSettings(ctx, session),
    dispose() {
      disposed = true
      stopCommands()
      for (const session of sessions.values()) session.dispose()
      sessions.clear()
    },
  }
}
