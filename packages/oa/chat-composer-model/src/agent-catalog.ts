/** Adapt the agent directory's entries. Nothing here knows any agent by name. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentChoice, AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import type { AgentEntry, AgentId, Choice as DirectoryChoice, ConfigOption, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { resolveCli, withModel, type Cli } from './catalog.ts'
import type { Choice, Item, SupplierEntry } from './types.ts'

/** How the picker says the directory's login states. */
const LOGINS: Readonly<Record<AgentEntry['login'], Cli['login']>> = {
  authenticated: 'authenticated', 'not-applicable': 'not-applicable', unknown: 'unknown', checking: 'unknown', 'signed-out': 'unknown',
}

function itemOf({ id, label, description }: DirectoryChoice): Item {
  return { id, label, ...description === '' ? {} : { detail: description } }
}

/** Says what is wrong with an agent, and what its modes and switches are, in the interface's language. */
export type Wording = Pick<AgentSessionsService, 'problemOf' | 'modeWords' | 'switchWords'>

/** What the Host found wrong with it is told and holds nothing back: whether it works shows once something is sent. */
function supplierOf({ id, label, official, models, defaultModelId, unlisted, problem, signIn }: AgentEntry['suppliers'][number]): SupplierEntry {
  return {
    id, label, official, ...unlisted ? { isUnlisted: true } : {}, ...problem === undefined ? {} : { trouble: problem },
    ...defaultModelId === undefined ? {} : { defaultModelId }, ...signIn === undefined ? {} : { signIn },
    models: models.map(model => ({
      ...itemOf(model), strengths: model.strengths.map(itemOf),
      ...model.defaultStrengthId === undefined ? {} : { defaultStrengthId: model.defaultStrengthId },
      ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
    })),
  }
}

/**
 * Describe a directory agent as a CLI of the picker.
 * @param entry - what the Host reports.
 * @param wording - says why it cannot be used, and what its modes are.
 * @returns the agent with its connections, models and modes.
 */
export function agentCli(entry: AgentEntry, wording: Wording): Cli {
  const problem = wording.problemOf(entry)
  const { defaults } = entry
  const unavailable = entry.availability === 'not-connected' ? 'not-connected' : 'unavailable'
  return resolveCli({
    id: entry.id, label: entry.label, ...entry.unlisted ? { isUnlisted: true } : {},
    ...entry.icon === undefined ? {} : { icon: entry.icon },
    ...problem === undefined ? {} : { detail: problem },
    availability: problem === undefined ? 'ready' : unavailable,
    login: LOGINS[entry.login],
    capabilities: [], models: [], suppliers: entry.suppliers.map(supplierOf),
    modes: entry.modes.map(mode => ({
      ...mode.standing ? { level: mode.standing.level } : {},
      ...wording.modeWords(mode), id: mode.id, showsDetail: true, isSelected: false, requiresConfirmation: mode.unattended,
      // One that has another model decide still has its steps looked at.
      dangerous: mode.unattended && mode.standing?.level !== 'reviewed',
    })),
    ...defaults.modeId === undefined ? {} : { defaultModeId: defaults.modeId },
    ...defaults.isSupplierSet === true && defaults.supplierId !== undefined ? { defaultSupplierId: defaults.supplierId } : {},
  })
}

/**
 * Describe the agent of a conversation that started: what cannot be changed any more is not there to choose.
 * @param entry - what the Host reports.
 * @param session - the conversation.
 * @param config - what can be changed about it now, with the values in use.
 * @param wording - says why the agent cannot be used, and what its modes are.
 * @returns the agent, with the connections the conversation can move to, or its own alone when it has to stay. Those that keep
 * their conversations elsewhere are marked.
 */
export function runningCli(entry: AgentEntry, session: SessionEntry, config: readonly ConfigOption[], wording: Wording): Cli {
  const canChange = session.actions.includes('configure') && config.length > 0
  const offered = config.find(option => option.category === 'supplier')
  const reachable = offered?.type === 'select' ? offered.options.map(({ value }) => value) : [session.supplierId]
  const isReachable = (id: string): boolean => session.supplierId === undefined || reachable.some(value => value === id)
  const canMove = session.actions.includes('move')
  const suppliers = canMove ? entry.suppliers : entry.suppliers.filter(({ id }) => isReachable(id))
  // The mode it is in is shown even when the agent no longer offers it: nothing is known of that one.
  const modeId = modeIn(session, config)
  const isListed = modeId === undefined || entry.modes.some(({ id }) => id === modeId)
  const modes = isListed ? entry.modes : [...entry.modes, { id: modeId, label: modeId, description: '', unattended: true }]
  const cli = agentCli({ ...entry, suppliers, modes }, wording)
  return {
    ...cli, capabilities: canChange ? ['configure'] : [],
    suppliers: cli.suppliers.map(supplier => isReachable(supplier.id) ? supplier : { ...supplier, isElsewhere: true }),
  }
}

function valueIn(config: readonly ConfigOption[], category: ConfigOption['category']): string | undefined {
  const option = config.find(candidate => candidate.category === category)
  return option?.type === 'select' ? option.currentValue : undefined
}

/** The mode the agent itself says the conversation is in, whatever was asked for. */
function modeIn(session: SessionEntry, config: readonly ConfigOption[]): string | undefined {
  return valueIn(config, 'mode') ?? session.modeId
}

/**
 * Read what a started conversation runs with as a selection of the picker.
 * @param session - the conversation.
 * @param config - its options, which are newer than the list's.
 * @param cli - its agent.
 * @returns the selection.
 */
export function runningChoice(session: SessionEntry, config: readonly ConfigOption[], cli: Cli | undefined): Choice {
  const strengthId = valueIn(config, 'thought_level')
  const modelId = valueIn(config, 'model') ?? session.modelId
  const modeId = modeIn(session, config)
  return {
    cliId: session.agentId, supplierId: valueIn(config, 'supplier') ?? session.supplierId ?? cli?.suppliers[0]?.id ?? '',
    ...modelId === undefined ? {} : { modelId }, ...strengthId === undefined ? {} : { strengthId },
    ...modeId === undefined ? {} : { modeId },
  }
}

/**
 * Read the picker's selection as what a directory agent is started with.
 * @param choice - selection below an agent of the directory.
 * @returns the same selection in the directory's terms.
 */
export function agentChoiceOf({ cliId, supplierId, modelId, strengthId, modeId }: Choice): AgentChoice {
  return {
    agentId: brandString<AgentId>(cliId), supplierId: brandString<SupplierId>(supplierId),
    ...modelId === undefined ? {} : { modelId }, ...strengthId === undefined ? {} : { strengthId },
    ...modeId === undefined ? {} : { modeId },
  }
}

/**
 * Read what a draft will be started with as a selection of the picker.
 * @param chosen - the choice made for it.
 * @param cli - its agent, whose default connection, or else the first offered, stands for one the choice does not name, with the model
 * that connection starts on.
 * @returns the selection.
 */
export function pickedChoice({ agentId, supplierId, ...settings }: AgentChoice, cli: Cli | undefined): Choice {
  if (supplierId !== undefined) return { ...settings, cliId: agentId, supplierId }
  const supplier = cli?.suppliers.find(({ id }) => id === cli.defaultSupplierId) ?? cli?.suppliers.find(({ isUnlisted }) => !isUnlisted)
  const route = { ...settings, cliId: agentId, supplierId: supplier?.id ?? '' }
  const modelId = settings.modelId ?? supplier?.defaultModelId
  return withModel(route, supplier?.models.find(({ id }) => id === modelId) ?? supplier?.models[0])
}
