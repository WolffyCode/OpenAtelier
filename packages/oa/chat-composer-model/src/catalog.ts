/** CLI roster and resolution of provider-qualified selections. */
import { storedMap, storeMap } from '@openatelier/chat-agent-sessions/client/service'
import type { ConfigChange, ConfigOption } from '@openatelier/agent-contracts/public'
import type { AgentEntry, Choice, Chosen, Item, ModelChoice, SupplierEntry } from './types.ts'

/** A resolved runtime with the implicit official provider expanded. */
export type Cli = AgentEntry & { readonly suppliers: readonly SupplierEntry[] }

/**
 * Normalize a single reported CLI without deriving availability from its name.
 * @param agent - backend description.
 * @returns it with its connections in the order of the settings.
 */
export function resolveCli(agent: AgentEntry): Cli {
  const suppliers: readonly SupplierEntry[] = agent.suppliers ?? [
    { id: agent.id, label: agent.label, official: true, models: agent.models },
  ]
  return { ...agent, suppliers }
}

/**
 * Determine whether a CLI can be browsed.
 * @param cli - reported availability.
 * @returns false for one no conversation can start with.
 */
export function usable(cli: Cli): boolean {
  return cli.availability === 'ready'
}

/**
 * Resolve IDs in their parent namespaces, including references no longer present.
 * @param clis - host catalog.
 * @param choice - path or active selection.
 * @returns the deepest entries still available.
 */
export function resolvePath(clis: readonly Cli[], choice: Choice | null) {
  const cli = clis.find(entry => entry.id === choice?.cliId)
  const supplier = cli?.suppliers.find(entry => entry.id === choice?.supplierId)
  const model = supplier?.models.find(entry => entry.id === choice?.modelId)
  return { cli, supplier, model }
}

/** Prefer an explicit target choice still offered, then the target default or its first mode. */
export function targetMode(cli: Cli, preferred?: string): string | undefined {
  return prefer(cli.modes, preferred, cli.defaultModeId) ?? cli.modes[0]?.id
}

function prefer(items: readonly Item[] | undefined, wanted?: string, fallback?: string) {
  return items?.find(item => item.id === wanted)?.id ?? items?.find(item => item.id === fallback)?.id
}

/**
 * Select a model and keep the old effort only if the new model offers it.
 * @param route - CLI and connection with optional previous settings.
 * @param model - chosen model, absent on an empty connection.
 * @returns a path with no obsolete effort or model.
 */
export function withModel(route: Choice, model?: ModelChoice): Choice {
  const strengthId = prefer(model?.strengths, route.strengthId, model?.defaultStrengthId)
  return {
    cliId: route.cliId, supplierId: route.supplierId,
    ...route.modeId === undefined ? {} : { modeId: route.modeId },
    ...model ? { modelId: model.id } : {},
    ...strengthId === undefined ? {} : { strengthId },
  }
}

const storageKey = 'oa.composer.permissions'
type Settings = { modeId?: string; switches: ConfigChange[] }

function settingsOf(value: unknown): Settings | undefined {
  if (!value || typeof value !== 'object' || !('switches' in value) || !Array.isArray(value.switches)) return undefined
  const modeId = 'modeId' in value ? value.modeId : undefined
  if (modeId !== undefined && typeof modeId !== 'string') return undefined
  const switches: ConfigChange[] = []
  for (const item of value.switches as unknown[]) {
    if (!item || typeof item !== 'object' || !('configId' in item) || typeof item.configId !== 'string' || !('value' in item)
      || typeof item.value !== 'boolean' && typeof item.value !== 'string') return undefined
    switches.push({ configId: item.configId, value: item.value })
  }
  return { ...modeId && { modeId }, switches }
}

/** Model choices stay local to this registry. Modes and switches survive a reload per connection. */
export class Recall {
  private readonly choices = new Map<string, Choice>()
  private readonly permissions = new Map<string, Settings>()

  constructor() {
    if (typeof localStorage === 'undefined') return
    for (const [key, value] of storedMap<unknown, unknown>(storageKey)) {
      const settings = settingsOf(value)
      if (typeof key === 'string' && settings) this.permissions.set(key, settings)
    }
  }

  rememberModel(host: string, choice: Choice) {
    const key = JSON.stringify([host, choice.cliId, choice.supplierId])
    this.choices.set(JSON.stringify([host, choice.cliId]), choice)
    this.choices.set(key, choice)
  }

  remember(host: string, choice: Choice, change?: ConfigChange) {
    this.rememberModel(host, choice)
    const key = JSON.stringify([host, choice.cliId, choice.supplierId])
    const previous = this.permissions.get(key)
    const saved = previous?.switches ?? []
    const updates = change ? [change] : choice.config ?? []
    const switches = [...saved.filter(item => !updates.some(update => update.configId === item.configId)), ...updates]
    const modeId = change ? previous?.modeId : choice.modeId
    const settings = { ...modeId && { modeId }, switches }
    this.permissions.set(key, settings)
    if (typeof localStorage !== 'undefined') storeMap(storageKey, this.permissions)
  }

  savedSwitches(host: string, choice: Choice): readonly ConfigChange[] {
    return this.permissions.get(JSON.stringify([host, choice.cliId, choice.supplierId]))?.switches ?? []
  }

  switches(host: string, cli: string, supplier: string, offered: readonly ConfigOption[]): ConfigChange[] {
    const saved = this.permissions.get(JSON.stringify([host, cli, supplier]))?.switches ?? []
    return saved.filter(({ configId, value }) => offered.some(option => option.id === configId
      && (option.type === 'boolean' ? typeof value === 'boolean' : option.options.some(entry => entry.value === value))))
  }

  restore(host: string, cli: Cli, supplierId?: string): Choice | null {
    const standard = supplierId === undefined ? cli.suppliers.find(entry => entry.id === cli.defaultSupplierId) : undefined
    // Taken whether or not it works, which the conversation tells: another one would run on another account unnoticed.
    if (standard) return this.starting(host, cli, standard)
    const remembered = this.choices.get(JSON.stringify([host, cli.id]))
    const wanted = supplierId ?? remembered?.supplierId
    const supplier = cli.suppliers.find(entry => entry.id === wanted) ?? cli.suppliers[0]
    if (!supplier) return null
    return this.starting(host, cli, supplier, this.choices.get(JSON.stringify([host, cli.id, supplier.id])))
  }

  /**
   * Start on a connection with its own defaults, or as it was used last.
   * @param host - host of the connection.
   * @param cli - its CLI.
   * @param supplier - the connection.
   * @param last - model and effort used there last, left out for the defaults.
   */
  private starting(host: string, cli: Cli, supplier: SupplierEntry, last?: Choice): Choice {
    const modeId = targetMode(cli, this.permissions.get(JSON.stringify([host, cli.id, supplier.id]))?.modeId)
    const model = supplier.models.find(entry => entry.id === last?.modelId)
      ?? supplier.models.find(entry => entry.id === supplier.defaultModelId) ?? supplier.models[0]
    return withModel({
      cliId: cli.id, supplierId: supplier.id,
      ...modeId === undefined ? {} : { modeId },
      ...last?.strengthId === undefined ? {} : { strengthId: last.strengthId },
    }, model)
  }
}

/**
 * Build the committed toolbar, independently of the browsing cursor.
 * @param clis - host catalog.
 * @param choice - staged or effective path.
 * @param loading - whether provider data is unresolved.
 * @returns null before a choice exists.
 */
export function chosenOf(clis: readonly Cli[], choice: Choice | null, loading: boolean): Chosen | null {
  if (!choice) return null
  const { cli, supplier, model } = resolvePath(clis, choice)
  let kind: Chosen['supplier']['kind'] = 'custom'
  if (!supplier) kind = loading ? 'official' : 'missing'
  else if (supplier.official) kind = 'official'
  const strengths = model?.strengths ?? []
  // The model's default is not claimed for a conversation that reports no strength: it may run with another one.
  const level = strengths.findIndex(item => item.id === choice.strengthId)
  let selected: Item | null = model ?? null
  if (!selected && !loading && choice.modelId) selected = { id: choice.modelId, label: choice.modelId }
  return {
    cli: {
      ...cli ?? { id: choice.cliId, label: choice.cliId },
      isDisabled: !cli || !usable(cli), ...cli?.detail ? { problem: cli.detail } : {},
    },
    supplier: { id: choice.supplierId, label: supplier?.label ?? '', kind, isOfficial: supplier?.official === true },
    model: selected, isModelLoading: loading && !model, strengths, level,
    mode: cli?.modes.find(mode => mode.id === choice.modeId) ?? null,
  }
}
