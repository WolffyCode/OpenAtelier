/** How DeepSeek's agent works in new conversations: the default of DSH's own agent presets, read and set where DSH keeps it. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-agent-preset/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { presetDisplayText, requiresCodingTools } from '@deepseek-ai/dsh-agent-preset-registry/display'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { ValueSource } from '@openatelier/canvas/client/observable'

/** Where DSH keeps which preset new conversations begin with. */
const PRESET_SETTINGS = 'agent-preset-registry'

/** One way to work. */
export interface WorkMode {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly isDefault: boolean
}

/** The ways there are, and setting the one new conversations begin with. */
export interface WorkModes {
  /** Empty where the Host has none to choose from. */
  readonly view: HostObservable<readonly WorkMode[]>
  set(id: string): Promise<RemoteResult<void>>
}

/**
 * Follow the ways DeepSeek's agent can work.
 * @param ctx - the plugin's context, which stops it.
 * @returns them.
 */
export function followWorkModes(ctx: Context): WorkModes {
  const view = new ValueSource<readonly WorkMode[]>([])
  const settings = ctx.configForms.get(PRESET_SETTINGS)
  const developerTools = ctx.configForms.developerTools.enabled
  const t = ctx.locale.bind('settings.agentPreset')
  let asked = 0
  const read = async (): Promise<void> => {
    const turn = ++asked
    const result = await ctx.remote.agentPresets.list()
    if (turn !== asked || !result.ok) return
    const offered = result.value.presets.filter(preset => (
      preset.broken === undefined && (developerTools.getSnapshot() || !requiresCodingTools(preset))
    ))
    view.set(offered.map((preset) => {
      const { name, description = '' } = presetDisplayText(preset, t)
      return { id: preset.id, name, description, isDefault: preset.isDefault }
    }))
  }
  const refresh = (): void => {
    read().catch((error: unknown) => { console.error('settings-roles: the work modes of DeepSeek are not known', error) })
  }
  ctx.effect(() => {
    const stops = [settings, developerTools, ctx.locale].map(source => source.subscribe(refresh))
    refresh()
    return () => {
      asked++
      stops.forEach((stop) => { stop() })
    }
  }, 'settings-roles: work modes of DeepSeek')
  return {
    view,
    set: async (id) => {
      const result = await ctx.remote.settings.update(PRESET_SETTINGS, { selectedDefault: id }, undefined)
      return result.ok ? { ok: true, value: undefined } : result
    },
  }
}
