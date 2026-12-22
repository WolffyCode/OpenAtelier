/**
 * Settings a conversation has before it started, taken to another Session or back to what a new one has: they go along
 * when a conversation that has not started changes its directory, which gives it another Session, and do not stay on a
 * blank one that is used again.
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { DshSessionSettings, type DshSetting } from './dsh-settings.ts'
import { shows } from './shows.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Both conversations, while settings go from one to the other. */
    oaComposerCarry: unknown
  }
}

/** A setting the other conversation did not get; a switch of the agent's own by its name. */
export type LostSetting = { readonly kind: 'model' | 'mode' | 'planning' | 'persona' } | { readonly kind: 'switch'; readonly name: string }

const KIND_OF: Readonly<Record<DshSetting, 'model' | 'mode' | 'planning'>> = { model: 'model', modeId: 'mode', isPlanning: 'planning' }

/**
 * Tell apart what a blank conversation is set to at two moments.
 * @param ctx - embedded chat plugin scope.
 * @param session - the conversation, retained by the caller.
 * @returns the same text as long as nothing was set differently.
 */
export function settingsKey(ctx: Context, session: SessionId): string {
  const binding = ctx.sessions.binding(session)
  const own = binding === undefined ? {} : new DshSessionSettings(ctx, binding).read()
  return JSON.stringify([ctx.agentSessions.draftKey(session), own])
}

/**
 * Set a blank conversation to everything another one is set to: the agent with its connection, model, strength, mode and
 * switches, and what DSH keeps on the Session itself, which is also there while another agent is chosen.
 * @param ctx - embedded chat plugin scope.
 * @param from - the conversation the user set.
 * @param to - the one that takes its place.
 * @returns what the other one does not have in the end, read back from it; empty when it has everything.
 */
export function carrySettings(ctx: Context, from: SessionId, to: SessionId): Promise<readonly LostSetting[]> {
  // Connected, as the settings DSH keeps are only told of a Session that is.
  const connected = { source: 'oaComposerCarry' } as const
  return ctx.sessions.using(from, connected, before => ctx.sessions.using(to, connected, async (after) => {
    // Its directory is what the agent is asked about, and later started in.
    if (!await shows(ctx.sessions.list, ({ byId }) => byId[to]?.cwd !== undefined)) {
      throw new HarnessError('新会话还没有目录', 'OA_COMPOSER_DIRECTORY_UNKNOWN')
    }
    const refused = await ctx.agentSessions.copyDraft(from, to)
    const options = ctx.agentSessions.offers.getSnapshot().get(from)?.options ?? []
    const lost: LostSetting[] = (refused.config ?? []).map(({ configId }) => {
      const option = options.find(({ id }) => id === configId)
      return { kind: 'switch', name: (option && ctx.agentSessions.switchWords(option)?.label) ?? option?.name ?? configId }
    })
    if (refused.personaId !== undefined) lost.push({ kind: 'persona' })
    if (lost.length > 0) return lost
    const own = new DshSessionSettings(ctx, before.binding)
    if (!await own.known()) return [{ kind: 'model' }]
    const missing = await new DshSessionSettings(ctx, after.binding).take(own.read())
    return missing.map(setting => ({ kind: KIND_OF[setting] }))
  }))
}

/**
 * Set a blank conversation used before back to what a new one has: DSH uses one that was left again, and what was set
 * for it then, such as letting the agent do everything unasked, was not set for the conversation the user opens now.
 * @param ctx - embedded chat plugin scope.
 * @param session - the conversation; no agent of the directory is chosen for it.
 * @returns whether it has all of that, read back from it.
 */
export function resetSettings(ctx: Context, session: SessionId): Promise<boolean> {
  return ctx.sessions.using(session, { source: 'oaComposerCarry' }, async ({ binding }) => {
    const [models, modes] = await Promise.all([ctx.remote.models.catalog(), ctx.remote.permissionPresets.catalog()])
    if (!models.ok || !modes.ok) return false
    const own = new DshSessionSettings(ctx, binding)
    if (!await own.known()) return false
    const missing = await own.take({
      model: models.value.default, modeId: modes.value.defaultPreset,
      ...own.read().isPlanning === undefined ? {} : { isPlanning: false },
    })
    return missing.length === 0
  })
}
