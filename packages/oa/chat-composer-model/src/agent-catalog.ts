/** Adapt the agent directory's entries. Nothing here knows any agent by name. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentChoice, AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import type { AgentEntry, AgentId, Choice as DirectoryChoice, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { resolveCli, type Cli } from './catalog.ts'
import type { Choice, Item, SupplierEntry } from './types.ts'

/** How the picker says the directory's login states. */
const LOGINS: Readonly<Record<AgentEntry['login'], Cli['login']>> = {
  authenticated: 'authenticated', 'not-applicable': 'not-applicable', unknown: 'unknown', checking: 'unknown', required: 'unauthenticated',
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
    id, label, official, status, ...problem === undefined ? {} : { problem }, ...defaultModelId === undefined ? {} : { defaultModelId },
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
 * Read what a conversation runs with, or will be started with, as a selection of the picker.
 * @param running - the Session, or the choice made for a draft.
 * @param cli - its agent, whose first connection stands for one the Session does not name.
 * @returns the selection.
 */
export function pickedChoice(running: AgentChoice | SessionEntry, cli: Cli | undefined): Choice {
  const { agentId, supplierId, modelId, modeId } = running
  const strength = 'strengthId' in running ? { strengthId: running.strengthId } : {}
  return {
    cliId: agentId, supplierId: supplierId ?? cli?.suppliers[0]?.id ?? '', ...strength,
    ...modelId === undefined ? {} : { modelId }, ...modeId === undefined ? {} : { modeId },
  }
}
