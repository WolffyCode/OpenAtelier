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
 * Resolve effort within the selected model, never from another model on the same connection.
 * @param route - CLI and connection with optional previous settings.
 * @param model - chosen model, absent on an empty connection.
 * @param preferred - effort saved for this model, if any.
 * @returns a path with no obsolete effort or model.
 */
export function withModel(route: Choice, model?: ModelChoice, preferred?: string): Choice {
  const current = route.modelId === model?.id ? route.strengthId : undefined
  const strengthId = prefer(model?.strengths, current ?? preferred, model?.defaultStrengthId) ?? model?.strengths?.[0]?.id
  return {
    cliId: route.cliId, supplierId: route.supplierId,
    ...route.modeId === undefined ? {} : { modeId: route.modeId },
    ...model ? { modelId: model.id } : {},
    ...strengthId === undefined ? {} : { strengthId },
  }
}

const storageKey = 'oa.composer.preferences'
type Settings = { modelId: string | null; modeId?: string; switches: ConfigChange[] }

function settingsOf(value: unknown): Settings | undefined {
  if (!value || typeof value !== 'object' || !('switches' in value) || !Array.isArray(value.switches)) return undefined
  if (!('modelId' in value) || value.modelId !== null && typeof value.modelId !== 'string') return undefined
  const modeId = 'modeId' in value ? value.modeId : undefined
  if (modeId !== undefined && typeof modeId !== 'string') return undefined
  const switches: ConfigChange[] = []
  for (const item of value.switches as unknown[]) {
    if (!item || typeof item !== 'object' || !('configId' in item) || typeof item.configId !== 'string' || !('value' in item)
      || typeof item.value !== 'boolean' && typeof item.value !== 'string') return undefined
    switches.push({ configId: item.configId, value: item.value })
  }
  return { modelId: value.modelId, ...modeId && { modeId }, switches }
}

/** Each path prefix remembers the last selection in its own list across reloads. */
export class Recall {
  private readonly preferences = new Map<string, string | Settings>()

  constructor() {
    if (typeof localStorage === 'undefined') return
    for (const [key, value] of storedMap<unknown, unknown>(storageKey)) {
      if (typeof key !== 'string') continue
      const entry = typeof value === 'string' ? value : settingsOf(value)
      if (entry !== undefined) this.preferences.set(key, entry)
    }
  }

  private settings(host: string, cli: string, supplier: string) {
    const value = this.preferences.get(JSON.stringify([host, cli, supplier]))
    return typeof value === 'object' ? value : undefined
  }

  private selected(...path: string[]) {
    const value = this.preferences.get(JSON.stringify(path))
    return typeof value === 'string' ? value : undefined
  }

  lastCli(host: string): string | undefined {
    return this.selected(host)
  }

  selectModel(host: string, route: Choice, model?: ModelChoice): Choice {
    const preferred = model && this.selected(host, route.cliId, route.supplierId, model.id)
    return withModel(route, model, preferred)
  }

  /** Model picks and individual switch changes must not promote a conversation's permission to a default. */
  remember(host: string, choice: Choice, change?: ConfigChange | 'model') {
    const { cliId, supplierId, modelId, strengthId } = choice
    const previous = this.settings(host, cliId, supplierId)
    const saved = previous?.switches ?? []
    let updates = choice.config ?? []
    if (change === 'model') updates = []
    else if (change) updates = [change]
    const switches = [...saved.filter(item => !updates.some(update => update.configId === item.configId)), ...updates]
    const modeId = change ? previous?.modeId : choice.modeId
    this.preferences.set(JSON.stringify([host]), cliId)
    this.preferences.set(JSON.stringify([host, cliId]), supplierId)
    this.preferences.set(JSON.stringify([host, cliId, supplierId]), {
      modelId: modelId ?? previous?.modelId ?? null, ...modeId && { modeId }, switches,
    })
    if (modelId && strengthId) this.preferences.set(JSON.stringify([host, cliId, supplierId, modelId]), strengthId)
    if (typeof localStorage !== 'undefined') storeMap(storageKey, this.preferences)
  }

  savedSwitches(host: string, choice: Choice): readonly ConfigChange[] {
    return this.settings(host, choice.cliId, choice.supplierId)?.switches ?? []
  }

  switches(host: string, cli: string, supplier: string, offered: readonly ConfigOption[]): ConfigChange[] {
    const saved = this.settings(host, cli, supplier)?.switches ?? []
    return saved.filter(({ configId, value }) => offered.some(option => option.id === configId
      && (option.type === 'boolean' ? typeof value === 'boolean' : option.options.some(entry => entry.value === value))))
  }

  restore(host: string, cli: Cli, supplierId?: string): Choice | null {
    const wanted = supplierId ?? this.selected(host, cli.id)
    const supplier = cli.suppliers.find(entry => entry.id === wanted)
      ?? cli.suppliers.find(entry => entry.id === cli.defaultSupplierId)
      ?? cli.suppliers[0]
    if (!supplier) return null
    const saved = this.settings(host, cli.id, supplier.id)
    const modeId = targetMode(cli, saved?.modeId)
    const model = supplier.models.find(entry => entry.id === saved?.modelId)
      ?? supplier.models.find(entry => entry.id === supplier.defaultModelId)
      ?? supplier.models[0]
    return this.selectModel(host, {
      cliId: cli.id, supplierId: supplier.id,
      ...modeId === undefined ? {} : { modeId },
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
