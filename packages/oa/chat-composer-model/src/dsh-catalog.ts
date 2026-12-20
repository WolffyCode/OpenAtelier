/** Adapt the browser model directory without reading connection settings or credentials. */
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { PermissionCatalog } from '@deepseek-ai/dsh-permission-presets/client'
import { resolveCli, type Cli } from './catalog.ts'
import type { Choice, ComposerConfig, Item, Mode, SupplierEntry } from './types.ts'

const FULL_ACCESS = 'danger-full-access'
const AUTO_REVIEW = 'auto'

function itemOf(entry: { id: string; name: string; description?: string }): Item {
  return { id: entry.id, label: entry.name, ...entry.description ? { detail: entry.description } : {} }
}

/** The catalog default and the Session selection may differ. */
export type Routes = Pick<ModelCatalog, 'groups' | 'failures'> & Partial<Pick<ModelCatalog, 'default'>>

function suppliersOf(routes: Routes): SupplierEntry[] {
  const suppliers = routes.groups.map((group): SupplierEntry => {
    let defaultModelId = group.models[0]?.id
    if (routes.default?.provider === group.id) defaultModelId = routes.default.model
    return {
      ...itemOf(group), official: false, status: 'ready',
      ...defaultModelId ? { defaultModelId } : {},
      models: group.models.map((model) => {
        const reasoning = model.reasoning
        if (!reasoning?.efforts.length) return itemOf(model)
        return {
          ...itemOf(model), strengths: reasoning.efforts.map(itemOf),
          ...reasoning.defaultEffort ? { defaultStrengthId: reasoning.defaultEffort } : {},
        }
      }),
    }
  })
  for (const failure of routes.failures) {
    suppliers.push({ ...itemOf(failure), official: false, status: 'unavailable', problem: failure.message, models: [] })
  }
  return suppliers
}

/**
 * Project only configured CLIs and connections. A connection list restricts the live routes by id.
 * @param config - deployment configuration.
 * @param routes - model groups and failed connections.
 * @param permissions - available permission options.
 * @returns resolved roster including unavailable CLI placeholders.
 */
export function clisOf(config: ComposerConfig, routes: Routes, permissions?: PermissionCatalog): Cli[] {
  const modes: Mode[] = (permissions?.options ?? []).map(option => ({
    id: option.value, label: option.name, ...option.description ? { detail: option.description } : {},
    isSelected: false, dangerous: option.value === FULL_ACCESS,
    requiresConfirmation: option.value === FULL_ACCESS || option.value === AUTO_REVIEW,
  }))
  const providers = suppliersOf(routes)
  return config.clis.filter(entry => entry.enabled).toSorted((a, b) => a.order - b.order).map((entry) => {
    const { backend, suppliers, enabled: _enabled, order: _order, ...item } = entry
    if (backend.kind === 'paseo') {
      return resolveCli({
        ...item, detail: item.detail ?? '本地 CLI 尚未接入', availability: 'unavailable', login: 'not-applicable',
        capabilities: [], models: [], modes: [], ...suppliers ? { suppliers } : {},
      })
    }
    const connections = suppliers?.flatMap((configured) => {
      const matching = providers.find(provider => provider.id === configured.id)
      if (!matching) return []
      return [{ ...matching, label: configured.label, official: configured.official }]
    }) ?? providers
    const ready = connections.some(provider => provider.models.length > 0)
    return resolveCli({
      ...item, availability: ready ? 'ready' : 'unavailable', login: 'not-applicable',
      ...ready ? {} : { detail: connections[0]?.problem ?? '没有可用的模型连接' },
      suppliers: connections, models: [], modes, capabilities: ['configure'],
      ...permissions ? { defaultModeId: permissions.defaultPreset } : {},
    })
  })
}

/**
 * Read an effective selection even after the connection has been removed.
 * @param cli - the configured embedded runtime.
 * @param current - live provider-qualified choice.
 * @param modeId - current permissions projection.
 * @returns null until a runtime and selection exist.
 */
export function activeChoice(cli: Cli | undefined, current: ModelCatalog['default'] | null, modeId?: string): Choice | null {
  if (!cli || !current) return null
  const connection = cli.suppliers.find(entry => entry.id === current.provider)
  const model = connection?.models.find(entry => entry.id === current.model)
  const effort = current.reasoningEffort ?? model?.defaultStrengthId
  return {
    cliId: cli.id, supplierId: current.provider, modelId: current.model,
    ...effort && model?.strengths?.some(entry => entry.id === effort) ? { strengthId: effort } : {},
    ...modeId ? { modeId } : {},
  }
}
