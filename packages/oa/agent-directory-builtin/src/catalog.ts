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

/** What the user configures about one model provider of DSH besides the provider itself. */
export interface OfferedProvider {
  /** The provider's route. */
  id: string
  /** The user's own words about it, shown only in the settings. */
  note?: string
  /** Whether new conversations are offered it. Defaults to true. */
  enabled?: boolean
}

/** How the user wants the model providers offered. */
export interface Offering {
  /** In the user's order. One that is not among them comes after these. */
  readonly providers: readonly OfferedProvider[]
  /** The one every new conversation starts on; the one used last when absent. */
  readonly defaultProvider: string | undefined
}

/** @param entries The connections.
 * @param offering How the user wants them offered.
 * @returns Them in the user's order, marked where a new conversation is not offered one.
 */
export function arranged(entries: readonly SupplierEntry[], { providers }: Offering): SupplierEntry[] {
  const placeOf = ({ id }: SupplierEntry) => {
    const place = providers.findIndex(provider => provider.id === id)
    return place < 0 ? providers.length : place
  }
  return entries.toSorted((left, right) => placeOf(left) - placeOf(right)).map((entry) => {
    const isOffered = providers.find(({ id }) => id === entry.id)?.enabled !== false
    return isOffered ? entry : { ...entry, unlisted: true }
  })
}

/** The provider DSH comes with, and what the user knows it as. */
const ownProvider = 'deepseek-official'
const ownName = 'DeepSeek'

/** One connection per DSH model provider. A provider that cannot list its models is shown as unavailable. */
export async function suppliers(ctx: Context): Promise<SupplierEntry[]> {
  return Promise.all(ctx.llm.listProviders().map(async ({ id, name }): Promise<SupplierEntry> => {
    const supplier = { id: brandString<SupplierId>(id), label: id === ownProvider ? ownName : name, official: false } as const
    try {
      const models = await ctx.llm.listModels(id)
      return {
        // Every adapter lists nothing for a route whose key is missing, and a route that has its key serves some model.
        ...supplier, status: 'ready', ...models.length === 0 ? { problem: 'key-missing' } : {},
        models: await Promise.all(models.map(async (model) => {
          const { context } = await ctx.llm.resolveModelInfo(id, model.id)
          return {
            id: model.id, label: model.name, description: model.description ?? '', strengths: [],
            ...context === undefined ? {} : { contextWindow: context.contextWindow },
          }
        })),
      }
    } catch (error) {
      ctx.logger.warn('Built-in model catalog unavailable for %s (%s)', id, error instanceof Error ? error.name : typeof error)
      return { ...supplier, status: 'unavailable', models: [] }
    }
  }))
}

export type BuiltinHostServices = Context & {
  agentDefaultModel: {
    currentSelection(): { provider: string; model: string }
    saveSelection(selection: { provider: string; model: string }): Promise<void>
  }
}

/**
 * A new conversation starts on what `agentDefaultModel` says, which follows whatever was picked last. While the user has
 * chosen a provider to start on, it is put back there.
 * @param ctx Host services.
 * @param provider The chosen provider, or undefined for the one used last.
 */
export async function keepDefault(ctx: BuiltinHostServices, provider: string | undefined): Promise<void> {
  if (provider === undefined || ctx.agentDefaultModel.currentSelection().provider === provider) return
  if (!ctx.llm.listProviders().some(({ id }) => id === provider)) return
  const [model] = await ctx.llm.listModels(provider)
  if (model !== undefined) await ctx.agentDefaultModel.saveSelection({ provider, model: model.id })
}

export async function describeBuiltin(ctx: BuiltinHostServices, hostId: HostId, offering: Offering): Promise<AgentReport> {
  const current = ctx.agentDefaultModel.currentSelection()
  const offered = arranged(await suppliers(ctx), offering).map((supplier) => {
    const isPreferred = supplier.id === current.provider && supplier.models.some(model => model.id === current.model)
    return isPreferred ? { ...supplier, defaultModelId: current.model } : supplier
  })
  const preferred = offered.find(supplier => supplier.defaultModelId !== undefined)
  const { defaultProvider } = offering
  const supplierId = defaultProvider === undefined ? preferred?.id : brandString<SupplierId>(defaultProvider)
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
      ...supplierId === undefined ? {} : { supplierId }, isSupplierSet: defaultProvider !== undefined,
      ...modes.some(mode => mode.id === catalog.defaultPreset) ? { modeId: catalog.defaultPreset } : {},
    },
  }
}
