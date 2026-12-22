/** Adapt the agent directory's entries. Nothing here knows any agent by name. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentChoice, AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import type { AgentEntry, AgentId, Choice as DirectoryChoice, ConfigOption, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { resolveCli, type Cli } from './catalog.ts'
import type { Choice, Item, SupplierEntry } from './types.ts'

/** How the picker says the directory's login states. */
const LOGINS: Readonly<Record<AgentEntry['login'], Cli['login']>> = {
  authenticated: 'authenticated', 'not-applicable': 'not-applicable', unknown: 'unknown', checking: 'unknown', required: 'unauthenticated',
  'signed-out': 'unknown',
}

function itemOf({ id, label, description }: DirectoryChoice): Item {
  return { id, label, ...description === '' ? {} : { detail: description } }
}

/** Says what is wrong with an agent or a connection of it, in the interface's language. */
export type Problems = Pick<AgentSessionsService, 'problemOf' | 'supplierProblemOf'>

function supplierOf(supplier: AgentEntry['suppliers'][number], problems: Problems): SupplierEntry {
  const { id, label, official, status, models, defaultModelId } = supplier
  const problem = problems.supplierProblemOf(supplier)
  return {
    id, label, official, status: status === 'ready' && problem !== undefined ? 'warning' : status, ...problem === undefined ? {} : { problem }, ...defaultModelId === undefined ? {} : { defaultModelId },
    models: models.map(model => ({
      ...itemOf(model), strengths: model.strengths.map(itemOf),
      ...model.defaultStrengthId === undefined ? {} : { defaultStrengthId: model.defaultStrengthId },
    })),
  }
}

/**
 * Describe a directory agent as a CLI of the picker.
 * @param entry - what the Host reports.
 * @param problems - says why it, or a connection of it, cannot be used.
 * @returns the agent with its connections, models and modes.
 */
export function agentCli(entry: AgentEntry, problems: Problems): Cli {
  const problem = problems.problemOf(entry)
  return resolveCli({
    id: entry.id, label: entry.label, ...entry.icon === undefined ? {} : { icon: entry.icon },
    ...problem === undefined ? {} : { detail: problem },
    availability: problem === undefined ? 'ready' : 'unavailable',
    login: LOGINS[entry.login],
    capabilities: [], models: [], suppliers: entry.suppliers.map(supplier => supplierOf(supplier, problems)),
    modes: entry.modes.map(mode => ({
      ...itemOf(mode), isSelected: false, dangerous: mode.unattended, requiresConfirmation: mode.unattended,
    })),
    ...entry.defaults.modeId === undefined ? {} : { defaultModeId: entry.defaults.modeId },
  })
}

/**
 * Describe the agent of a conversation that started: what cannot be changed any more is not there to choose.
 * @param entry - what the Host reports.
 * @param session - the conversation.
 * @param config - what can be changed about it now, with the values in use.
 * @param problems - says why the agent, or a connection of it, cannot be used.
 * @returns the agent, with its connection alone when the conversation has to stay with it.
 */
export function runningCli(entry: AgentEntry, session: SessionEntry, config: readonly ConfigOption[], problems: Problems): Cli {
  const canChange = session.actions.includes('configure') && config.length > 0
  const canChangeSupplier = config.some(option => option.category === 'supplier')
  const suppliers = canChangeSupplier || session.supplierId === undefined
    ? entry.suppliers : entry.suppliers.filter(supplier => supplier.id === session.supplierId)
  return { ...agentCli({ ...entry, suppliers }, problems), capabilities: canChange ? ['configure'] : [] }
}

/**
 * Read what a started conversation runs with as a selection of the picker.
 * @param session - the conversation.
 * @param config - its options, which are newer than the list's.
 * @param cli - its agent.
 * @returns the selection.
 */
export function runningChoice(session: SessionEntry, config: readonly ConfigOption[], cli: Cli | undefined): Choice {
  const valueOf = (category: ConfigOption['category']): string | undefined => {
    const option = config.find(candidate => candidate.category === category)
    return option?.type === 'select' ? option.currentValue : undefined
  }
  const strengthId = valueOf('thought_level')
  const modelId = valueOf('model') ?? session.modelId
  const modeId = valueOf('mode') ?? session.modeId
  return {
    cliId: session.agentId, supplierId: valueOf('supplier') ?? session.supplierId ?? cli?.suppliers[0]?.id ?? '',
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
 * @param cli - its agent, whose first connection stands for one the choice does not name.
 * @returns the selection.
 */
export function pickedChoice({ agentId, supplierId, ...settings }: AgentChoice, cli: Cli | undefined): Choice {
  return { ...settings, cliId: agentId, supplierId: supplierId ?? cli?.suppliers[0]?.id ?? '' }
}
