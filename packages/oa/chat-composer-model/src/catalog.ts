/** Configured CLI roster and resolution of provider-qualified selections. */
import type { AgentEntry, Choice, Chosen, ComposerConfig, Item, ModelChoice, SupplierEntry } from './types.ts'

/** Built-in deployment configuration. Alternate deployments supply the complete list. */
export const DEFAULT_COMPOSER_CONFIG: ComposerConfig = {
  clis: [
    { id: 'builtin:deepseek', label: 'DeepSeek', icon: 'bot', enabled: true, order: 0, backend: { kind: 'dsh' } },
    { id: 'claude-code', label: 'Claude', icon: 'claude', enabled: true, order: 1, backend: { kind: 'paseo', type: 'claude' } },
    { id: 'codex', label: 'Codex', icon: 'codex', enabled: true, order: 2, backend: { kind: 'paseo', type: 'codex' } },
  ],
}

/** A resolved runtime with the implicit official provider expanded. */
export type Cli = AgentEntry & { readonly suppliers: readonly SupplierEntry[] }

/**
 * Normalize a single reported CLI without deriving availability from its name.
 * @param agent - backend description.
 * @returns official entries followed by configured connections.
 */
export function resolveCli(agent: AgentEntry): Cli {
  const suppliers: readonly SupplierEntry[] = agent.suppliers ?? [
    { id: agent.id, label: '官方', official: true, status: 'ready', models: agent.models },
  ]
  return { ...agent, suppliers: suppliers.toSorted((left, right) => Number(right.official) - Number(left.official)) }
}

/**
 * Determine whether a CLI can be browsed.
 * @param cli - reported availability and login.
 * @returns false for missing installations and known login failures.
 */
export function usable(cli: Cli): boolean {
  return cli.availability === 'ready' && cli.login !== 'unauthenticated'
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

/** Local choices shared by the cards of one registry, isolated by host. */
export class Recall {
  private readonly choices = new Map<string, Choice>()

  remember(host: string, choice: Choice) {
    this.choices.set(JSON.stringify([host, choice.cliId]), choice)
    this.choices.set(JSON.stringify([host, choice.cliId, choice.supplierId]), choice)
  }

  restore(host: string, cli: Cli, supplierId?: string): Choice | null {
    const usableSuppliers = cli.suppliers.filter(entry => entry.status !== 'unavailable')
    const remembered = this.choices.get(JSON.stringify([host, cli.id]))
    const wanted = supplierId ?? remembered?.supplierId
    const supplier = usableSuppliers.find(entry => entry.id === wanted) ?? usableSuppliers[0]
    if (!supplier) return null
    const last = this.choices.get(JSON.stringify([host, cli.id, supplier.id]))
    const modeId = prefer(cli.modes, last?.modeId, cli.defaultModeId)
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
  else if (supplier.status !== 'ready') kind = 'warning'
  else if (supplier.official) kind = 'official'
  const strengths = model?.strengths ?? []
  const level = strengths.findIndex(item => item.id === (choice.strengthId ?? model?.defaultStrengthId))
  let selected: Item | null = model ?? null
  if (!selected && !loading && choice.modelId) selected = { id: choice.modelId, label: choice.modelId }
  return {
    cli: {
      ...cli ?? { id: choice.cliId, label: choice.cliId },
      isDisabled: !cli || !usable(cli), ...cli?.detail ? { problem: cli.detail } : {},
    },
    supplier: { id: choice.supplierId, label: supplier?.label ?? '', kind,
      ...supplier?.problem ? { problem: supplier.problem } : {} },
    model: selected, isModelLoading: loading && !model, strengths, level,
    mode: cli?.modes.find(mode => mode.id === choice.modeId) ?? null,
  }
}
