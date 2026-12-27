/** What an agent lets the user set beyond connection, model, strength and mode, before and after the start. */
import type { AgentChoice, DraftOffer } from '@openatelier/chat-agent-sessions/client/service'
import type { Wording } from './agent-catalog.ts'
import type { AgentEntry, ConfigOption, PersonaEntry, SessionEntry, SessionState } from '@openatelier/agent-contracts/public'
import type { AgentSwitch, SwitchChange, SwitchValue } from './types.ts'

/** Categories with a place of their own in the composer. */
const PLACED: ReadonlySet<ConfigOption['category']> = new Set(['mode', 'model', 'thought_level', 'supplier'])

/** The own switches known to change neither what the agent may do nor whom it asks. Any other is confirmed first. */
const HARMLESS: ReadonlySet<string> = new Set(['fast_mode', 'ultracode', 'service_tier'])

/** Never the ids of an agent's own switches, which come from the agent's settings. */
const PERSONA_ID = 'oa:persona'
const FALLBACK_ID = 'oa:fallback'

/** The agent as it is, without a definition of the user's. */
const NO_PERSONA: SwitchValue = { value: '', name: '' }

function ownSwitches(options: readonly ConfigOption[], { switchWords }: Pick<Wording, 'switchWords'>): AgentSwitch[] {
  return options.filter(option => !PLACED.has(option.category)).map((option): AgentSwitch => {
    const isHarmless = option.category === 'planning' || HARMLESS.has(option.id)
    const caution: Pick<AgentSwitch, 'asksFirst'> = isHarmless ? {} : { asksFirst: true }
    const own = { ...option, ...caution, kind: 'own' as const }
    const words = switchWords(option)
    if (words === undefined) return own
    const worded = { ...own, name: words.label, description: words.detail }
    if (worded.type === 'boolean') return worded
    return { ...worded, options: worded.options.map(entry => ({ ...entry, name: words.values.get(entry.value) ?? entry.name })) }
  })
}

/** The models of a connection, and the one it takes when none is chosen. */
function modelsOf(agent: AgentEntry | undefined, supplierId: string | undefined) {
  const supplier = agent?.suppliers.find(({ id }) => id === (supplierId ?? agent.defaults.supplierId))
  const models: SwitchValue[] = (supplier?.models ?? []).map(({ id, label }) => ({ value: id, name: label }))
  return { models, standard: supplier?.defaultModelId }
}

function personaSwitch(agent: AgentEntry, personas: readonly PersonaEntry[], chosen: string | undefined, { modeWords }: Pick<Wording, 'modeWords'>): AgentSwitch {
  const persona = personas.find(({ id }) => id === chosen)
  const { fileModeId } = persona ?? {}
  const named = agent.modes.find(({ id }) => id === fileModeId)
  const fileMode = named === undefined ? fileModeId : modeWords(named).label
  const unasked = personas.filter(({ mayActUnasked }) => mayActUnasked === true).map(({ label }) => label)
  return {
    id: PERSONA_ID, kind: 'persona', name: '', type: 'select', description: persona?.description ?? '', currentValue: persona?.id ?? '',
    options: [NO_PERSONA, ...personas.map(({ id, label, description }) => ({ value: id, name: label, description }))],
    ...fileMode === undefined ? {} : { fileMode },
    ...unasked.length === 0 ? {} : { unasked },
  }
}

/**
 * List what a conversation that has not started can be started with.
 * @param choice - what was chosen for it.
 * @param agent - its agent.
 * @param offer - what there is to choose from in its directory, as far as it is known.
 * @param wording - says what the agent's modes and switches are called.
 * @returns the switches, none for an agent that has none.
 */
export function draftSwitches(
  choice: AgentChoice, agent: AgentEntry | undefined, offer: DraftOffer | undefined,
  wording: Pick<Wording, 'modeWords' | 'switchWords'>,
): AgentSwitch[] {
  if (agent === undefined || offer === undefined) return []
  const { personas = [], options = [] } = offer
  const { models, standard } = modelsOf(agent, choice.supplierId)
  const others = models.filter(({ value }) => value !== (choice.modelId ?? standard))
  const fallback: AgentSwitch = {
    id: FALLBACK_ID, kind: 'fallback', name: '', description: '', type: 'order', currentValue: choice.fallbackModelIds ?? [], options: others,
  }
  const own = options.map((option): ConfigOption => {
    const value = choice.config?.find(({ configId }) => configId === option.id)?.value
    if (option.type === 'boolean') return typeof value === 'boolean' ? { ...option, currentValue: value } : option
    return typeof value === 'string' && option.options.some(entry => entry.value === value) ? { ...option, currentValue: value } : option
  })
  return [
    ...personas.length === 0 ? [] : [personaSwitch(agent, personas, choice.personaId, wording)],
    ...agent.inputs.fallbackModels === true && others.length > 0 ? [fallback] : [],
    ...ownSwitches(own, wording),
  ]
}

/**
 * Set one switch of a conversation that has not started.
 * @param choice - what was chosen for it.
 * @param id - the switch.
 * @param value - its new value.
 * @returns the choice with it.
 */
export function withSwitch(choice: AgentChoice, id: string, value: SwitchChange): AgentChoice {
  const { personaId: _persona, ...anyone } = choice
  if (id === PERSONA_ID) return typeof value === 'string' && value !== '' ? { ...anyone, personaId: value } : anyone
  if (typeof value === 'object') {
    const { fallbackModelIds: _fallback, ...alone } = choice
    return value.length === 0 ? alone : { ...alone, fallbackModelIds: value }
  }
  return { ...choice, config: [...(choice.config ?? []).filter(({ configId }) => configId !== id), { configId: id, value }] }
}

/**
 * Take the switches along to another connection, model or mode, as far as they still fit.
 * @param before - the choice they were set on.
 * @param next - the new selection.
 * @returns the new selection with them.
 */
export function keepSwitches(before: AgentChoice | undefined, next: AgentChoice): AgentChoice {
  if (before?.agentId !== next.agentId) return next
  const { personaId, fallbackModelIds = [], supplierId } = before
  const config = next.profile ? next.config : next.config ?? before.config
  const others = supplierId === next.supplierId ? fallbackModelIds.filter(id => id !== next.modelId) : []
  return {
    ...next, ...personaId === undefined ? {} : { personaId }, ...config === undefined || supplierId !== next.supplierId ? {} : { config },
    ...others.length === 0 ? {} : { fallbackModelIds: others },
  }
}

/**
 * List what a conversation runs with and what can still be set about it.
 * @param entry - the conversation.
 * @param state - what is known of it while it is open.
 * @param agent - its agent.
 * @param wording - says what the switches are called.
 * @returns the switches; the ones settled at the start are only shown.
 */
export function runningSwitches(
  entry: SessionEntry, state: Partial<SessionState>, agent: AgentEntry | undefined, wording: Pick<Wording, 'switchWords'>,
): AgentSwitch[] {
  const { personaId, fallbackModelIds = [], config = [] } = state
  const { models } = modelsOf(agent, entry.supplierId)
  const persona: AgentSwitch[] = personaId === undefined ? [] : [{
    id: PERSONA_ID, kind: 'persona', name: '', description: '', isFixed: true, type: 'select', currentValue: personaId,
    options: [{ value: personaId, name: agent?.personas?.find(({ id }) => id === personaId)?.label ?? personaId }],
  }]
  const fallback: AgentSwitch[] = fallbackModelIds.length === 0 ? [] : [{
    id: FALLBACK_ID, kind: 'fallback', name: '', description: '', isFixed: true, type: 'order', currentValue: fallbackModelIds,
    options: fallbackModelIds.map(id => ({ value: id, name: models.find(({ value }) => value === id)?.name ?? id })),
  }]
  return [...persona, ...fallback, ...entry.actions.includes('configure') ? ownSwitches(config, wording) : []]
}
