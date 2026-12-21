/** Resolve the selectable catalog through each enabled DSH route. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-permission-presets'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentReport } from '@openatelier/agent-contracts/host'
import type { HostId, ModeEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { deepSeekId } from './identity.ts'

/** Presets under which a tool runs without the user being asked. */
const unattendedPresets = new Set(['danger-full-access', 'auto'])

/** One connection per DSH model provider. A provider that cannot list its models is shown as unavailable. */
export async function suppliers(ctx: Context): Promise<SupplierEntry[]> {
  return Promise.all(ctx.llm.listProviders().map(async ({ id, name }): Promise<SupplierEntry> => {
    const supplier = { id: brandString<SupplierId>(id), label: name, official: false } as const
    try {
      const models = await ctx.llm.listModels(id)
      return {
        ...supplier, status: 'ready',
        models: models.map(model => ({ id: model.id, label: model.name, description: model.description ?? '', strengths: [] })),
      }
    } catch (error) {
      ctx.logger.warn('Built-in model catalog unavailable for %s (%s)', id, error instanceof Error ? error.name : typeof error)
      return { ...supplier, status: 'unavailable', models: [] }
    }
  }))
}

export type BuiltinHostServices = Context & {
  agentDefaultModel: { currentSelection(): { provider: string; model: string } }
}

export async function describeBuiltin(ctx: BuiltinHostServices, hostId: HostId): Promise<AgentReport> {
  const current = ctx.agentDefaultModel.currentSelection()
  const offered = (await suppliers(ctx)).map((supplier) => {
    const isPreferred = supplier.id === current.provider && supplier.models.some(model => model.id === current.model)
    return isPreferred ? { ...supplier, defaultModelId: current.model } : supplier
  })
  const preferred = offered.find(supplier => supplier.defaultModelId !== undefined)
  const isUsable = offered.some(supplier => supplier.models.length > 0)
  const catalog = ctx.permissionPresets.catalog()
  const modes: ModeEntry[] = catalog.options.map(option => ({
    id: option.value, label: option.name, description: option.description ?? '', unattended: unattendedPresets.has(option.value),
  }))
  return {
    hostId, id: deepSeekId, login: 'not-applicable',
    availability: isUsable ? 'ready' : 'disabled',
    capabilities: isUsable ? ['create'] : [],
    inputs: { prompt: {}, mcp: {}, plugins: [] },
    suppliers: offered, modes, defaults: {
      ...preferred ? { supplierId: preferred.id } : {},
      ...modes.some(mode => mode.id === catalog.defaultPreset) ? { modeId: catalog.defaultPreset } : {},
    },
  }
}
