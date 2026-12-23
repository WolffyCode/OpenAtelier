/** The settings a conversation has with DSH itself: they are the Session's own, set and read back there. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PermissionSelection } from '@deepseek-ai/dsh-permission-presets/client'
import { shows } from './shows.ts'

type ModelSelection = NonNullable<ModelCatalog['default']>

/** What DSH's plan mode tells of a Session: whether it plans, and whether a change waits for the next step. */
interface Planning { readonly active: boolean; readonly pending: boolean }

/** What a Session is set to; a part is absent where the Host has no such setting. */
export interface DshSettings {
  readonly model?: ModelSelection
  readonly modeId?: string
  /** Whether it plans first, counting a change that waits for the next step. */
  readonly isPlanning?: boolean
}

/** A part of {@link DshSettings}. */
export type DshSetting = keyof DshSettings

function modeOf(value: unknown): string | undefined {
  return (value as PermissionSelection | undefined)?.currentValue
}

function planningOf(value: unknown): boolean | undefined {
  const plan = value as Planning | undefined
  if (plan === undefined) return undefined
  return plan.pending ? !plan.active : plan.active
}

/** One Session's own settings. */
export class DshSessionSettings {
  /** The Session's models, shared with whatever else shows them. */
  readonly directory
  private readonly permissions
  readonly plan

  /**
   * @param ctx - embedded chat plugin scope.
   * @param binding - retained Session.
   */
  constructor(ctx: Context, private readonly binding: SessionBinding) {
    this.directory = ctx.modelDirectories.directoryFor(binding.sessionId)
    this.permissions = binding.session.projections.faceOf('permissions')
    this.plan = binding.session.projections.faceOf('plan')
  }

  /** Request a change only when the effective plan mode differs. */
  async setPlanning(enabled: boolean) {
    if (planningOf(this.plan.getSnapshot()) !== enabled) await this.command(enabled ? '/plan' : '/plan off')
    return shows(this.plan, value => planningOf(value) === enabled)
  }

  /** What the Session is set to now, as far as it is known. */
  read(): DshSettings {
    const { current } = this.directory.store.getSnapshot()
    const modeId = modeOf(this.permissions.getSnapshot())
    const isPlanning = planningOf(this.plan.getSnapshot())
    return {
      ...current === null ? {} : { model: this.withEffort(current) }, ...modeId === undefined ? {} : { modeId },
      ...isPlanning === undefined ? {} : { isPlanning },
    }
  }

  /** @returns once no model is being looked up or chosen; whether that came to an end. */
  async known(): Promise<boolean> {
    await this.directory.load()
    return shows(this.directory.store, ({ status }) => status !== 'idle' && status !== 'loading' && status !== 'selecting')
  }

  /** Set the model and its strength, until the Session shows them; rejects with the Host's reason. */
  async setModel(selection: ModelSelection): Promise<void> {
    if (this.hasModel(selection)) return
    const result = await this.directory.select(selection)
    if (!result.ok) throw result.error
    if (!await shows(this.directory.store, () => this.hasModel(selection))) {
      throw new HarnessError('模型没有切换过去', 'OA_COMPOSER_MODEL_UNAVAILABLE')
    }
  }

  /**
   * Set what the agent may do unasked, until the Session shows it: the Host answers before it tells the new mode, and a
   * command it took may have changed nothing. Rejects with the Host's reason.
   */
  async setMode(modeId: string): Promise<void> {
    if (modeOf(this.permissions.getSnapshot()) === modeId) return
    await this.command('/permission ' + modeId)
    if (!await shows(this.permissions, value => modeOf(value) === modeId)) {
      throw new HarnessError('权限没有切换过去', 'OA_COMPOSER_MODE_UNAVAILABLE')
    }
  }

  /**
   * Give the Session these settings, and see that it has them.
   * @param wanted - the settings.
   * @returns the ones it does not have in the end.
   */
  async take(wanted: DshSettings): Promise<readonly DshSetting[]> {
    const { model, modeId, isPlanning } = wanted
    const missing: DshSetting[] = []
    const attempt = async (setting: DshSetting, set: () => Promise<boolean>): Promise<void> => {
      try {
        if (await set()) return
      } catch (error) {
        console.warn(`[composer] ${setting} was not taken over`, error)
      }
      missing.push(setting)
    }
    if (model !== undefined) await attempt('model', async () => {
      if (!await this.known()) return false
      await this.setModel(model)
      return true
    })
    if (isPlanning !== undefined) await attempt('isPlanning', async () => {
      return this.setPlanning(isPlanning)
    })
    // Last, so a Session that did not take everything is not left behind with more than the usual allowed.
    if (modeId !== undefined && missing.length === 0) await attempt('modeId', async () => {
      await this.setMode(modeId)
      return true
    })
    return missing
  }

  private hasModel(wanted: ModelSelection): boolean {
    const { current } = this.directory.store.getSnapshot()
    if (current === null) return false
    const [now, then] = [this.withEffort(current), this.withEffort(wanted)]
    return now.provider === then.provider && now.model === then.model && now.reasoningEffort === then.reasoningEffort
  }

  /** The strength a model runs with is named also where it is the model's own. */
  private withEffort(selection: ModelSelection): ModelSelection {
    const { groups } = this.directory.store.getSnapshot()
    const model = groups.find(({ id }) => id === selection.provider)?.models.find(({ id }) => id === selection.model)
    const reasoningEffort = selection.reasoningEffort ?? model?.reasoning?.defaultEffort
    return { provider: selection.provider, model: selection.model, ...reasoningEffort === undefined ? {} : { reasoningEffort } }
  }

  private async command(line: string): Promise<void> {
    const result = await this.binding.session.command(line)
    if (!result.ok) throw result.error
    if (!result.value.matched) throw new HarnessError('当前会话不支持切换权限', 'OA_COMPOSER_MODE_UNAVAILABLE')
  }
}
