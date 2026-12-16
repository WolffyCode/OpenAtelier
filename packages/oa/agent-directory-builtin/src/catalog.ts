/** Resolve the selectable catalog through each enabled DSH route. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { AgentEntry, Choice, HostId } from '@openatelier/agent-contracts/public'
import { deepSeekId } from './identity.ts'

export function modelKey(provider: string, model: string): string {
  return JSON.stringify([provider, model])
}

export async function selections(ctx: Context) {
  const groups = await Promise.all(ctx.llm.listProviders().map(async ({ id, name }) => {
    try {
      const models = await ctx.llm.listModels(id)
      return models.map(model => ({
        provider: id, model: model.id,
        choice: { id: modelKey(id, model.id), label: name + ' / ' + model.name, description: model.description ?? '' },
      }))
    } catch (error) {
      ctx.logger.warn('Built-in model catalog unavailable for %s (%s)', id, error instanceof Error ? error.name : typeof error)
      return []
    }
  }))
  return groups.flat()
}

export type BuiltinHostServices = Context & {
  agentDefaultModel: { currentSelection(): { provider: string; model: string } }
}

export async function describeBuiltin(ctx: BuiltinHostServices, hostId: HostId): Promise<AgentEntry> {
  const models = (await selections(ctx)).map(route => route.choice)
  const catalog = ctx.permissionPresets.catalog()
  const modes: Choice[] = catalog.options.map(option => ({
    id: option.value, label: option.name, description: option.description ?? '',
  }))
  const current = ctx.agentDefaultModel.currentSelection()
  const preferred = modelKey(current.provider, current.model)
  return {
    hostId, id: deepSeekId, label: 'DeepSeek', login: 'not-applicable',
    availability: models.length ? 'ready' : 'disabled',
    capabilities: models.length ? ['create'] : [],
    models, modes, defaults: {
      ...models.some(model => model.id === preferred) ? { modelId: preferred } : {},
      ...modes.some(mode => mode.id === catalog.defaultPreset) ? { modeId: catalog.defaultPreset } : {},
    },
  }
}
