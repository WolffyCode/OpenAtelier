/** Adapt the browser model directory without reading connection settings or credentials. */
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { PermissionCatalog } from '@deepseek-ai/dsh-permission-presets/client'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { resolveCli, type Cli } from './catalog.ts'
import type { Choice, Item, Mode, SupplierEntry } from './types.ts'

const FULL_ACCESS = 'danger-full-access'
const AUTO_REVIEW = 'auto'

const levels = new Map<string, NonNullable<Mode['level']>>([
  ['read-only', 'ask-always'], ['workspace-write', 'ask-beyond-workspace'], [AUTO_REVIEW, 'reviewed'], [FULL_ACCESS, 'never-ask'],
])

function itemOf(entry: { id: string; name: string; description?: string }): Item {
  return { id: entry.id, label: entry.name, ...entry.description ? { detail: entry.description } : {} }
}

/** The catalog default and the Session selection may differ. */
export type Routes = Pick<ModelCatalog, 'groups' | 'failures'> & Partial<Pick<ModelCatalog, 'default'>>

/** The models each connection listed last, shown while it cannot list them. */
export type LastListed = Map<string, SupplierEntry>

function suppliersOf(routes: Routes, lastListed: LastListed): SupplierEntry[] {
  const suppliers = routes.groups.map((group): SupplierEntry => {
    let defaultModelId = group.models[0]?.id
    if (routes.default?.provider === group.id) defaultModelId = routes.default.model
    return {
      ...itemOf(group), official: false,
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
  for (const supplier of suppliers) lastListed.set(supplier.id, supplier)
  for (const failure of routes.failures) {
    suppliers.push({ models: [], ...lastListed.get(failure.id), ...itemOf(failure), official: false })
  }
  return suppliers
}

/** How the Host lists the agent DSH runs itself; its connections and default are only told by a Host with a directory. */
export type EmbeddedAgent = Item & Partial<Pick<AgentEntry, 'suppliers' | 'defaults' | 'unlisted'>>

/** The user's order, names and choice of what is offered, over what the routes tell. */
function arranged(connections: readonly SupplierEntry[], { suppliers = [] }: EmbeddedAgent): SupplierEntry[] {
  const place = ({ id }: SupplierEntry) => {
    const index = suppliers.findIndex(supplier => supplier.id === id)
    return index < 0 ? suppliers.length : index
  }
  return connections.toSorted((left, right) => place(left) - place(right)).map((connection) => {
    const listed = suppliers.find(({ id }) => id === connection.id)
    if (listed === undefined) return connection
    return {
      ...connection, label: listed.label, ...listed.unlisted ? { isUnlisted: true } : {},
      models: connection.models.map((model) => {
        const contextWindow = listed.models.find(({ id }) => id === model.id)?.contextWindow
        return contextWindow === undefined ? model : { ...model, contextWindow }
      }),
    }
  })
}

/**
 * Describe the agent DSH runs itself from its live routes.
 * @param agent - how the Host lists it.
 * @param routes - model groups and failed connections.
 * @param lastListed - what earlier calls found, brought up to date by this one.
 * @param permissions - available permission options.
 * @returns the agent with every connection.
 */
export function embeddedCli(agent: EmbeddedAgent, routes: Routes, lastListed: LastListed, permissions?: PermissionCatalog): Cli {
  const modes: Mode[] = (permissions?.options ?? []).map((option) => {
    const level = levels.get(option.value)
    return {
      ...level === undefined ? {} : { level },
      id: option.value, label: option.name, ...option.description ? { detail: option.description } : {},
      isSelected: false, dangerous: option.value === FULL_ACCESS,
      requiresConfirmation: option.value === FULL_ACCESS || option.value === AUTO_REVIEW,
    }
  })
  const { id, label, icon, defaults, unlisted } = agent
  const connections = arranged(suppliersOf(routes, lastListed), agent)
  const ready = connections.some(provider => provider.models.length > 0)
  const problem = routes.failures[0]?.message
  return resolveCli({
    id, label, ...unlisted ? { isUnlisted: true } : {}, ...icon === undefined ? {} : { icon }, availability: ready ? 'ready' : 'unavailable', login: 'not-applicable',
    ...ready || problem === undefined ? {} : { detail: problem },
    suppliers: connections, models: [], modes, capabilities: ['configure'],
    ...permissions ? { defaultModeId: permissions.defaultPreset } : {},
    ...defaults?.isSupplierSet === true && defaults.supplierId !== undefined ? { defaultSupplierId: defaults.supplierId } : {},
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
