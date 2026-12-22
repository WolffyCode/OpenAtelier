/** The one place that words the switches the interface knows, by what they are and never by the agent. */
import type { ConfigOption } from '@openatelier/agent-contracts/public'
import type { SwitchesKey } from './locales.ts'

/** What a switch is called, what it does, and what its values are called, in the words of the interface. */
export interface SwitchWords {
  readonly label: string
  readonly detail: string
  /** By value. One that is missing is not known, and keeps the agent's own name. */
  readonly values: ReadonlyMap<string, string>
}

interface Known {
  readonly label: SwitchesKey
  readonly detail: SwitchesKey
  readonly values?: ReadonlyMap<string, SwitchesKey>
}

const PLANNING: Known = { label: 'planning', detail: 'planning.detail' }

/** By the ids the daemon gives them. */
const KNOWN: ReadonlyMap<string, Known> = new Map<string, Known>([
  ['fast_mode', { label: 'fast', detail: 'fast.detail' }],
  ['ultracode', { label: 'ultracode', detail: 'ultracode.detail' }],
  ['service_tier', {
    label: 'tier', detail: 'tier.detail', values: new Map([['default', 'tier.default'], ['flex', 'tier.flex'], ['priority', 'tier.priority']]),
  }],
])

/**
 * Say what a switch is called and what it does.
 * @param option - the switch as its agent describes it.
 * @param translate - copy of the switches.
 * @returns the words, undefined for one nothing is known of, which keeps the agent's own.
 */
export function switchWords(
  { id, category }: Pick<ConfigOption, 'id' | 'category'>, translate: (key: SwitchesKey) => string,
): SwitchWords | undefined {
  const known = category === 'planning' ? PLANNING : KNOWN.get(id)
  if (known === undefined) return undefined
  const values = [...known.values ?? []].map(([value, key]): [string, string] => [value, translate(key)])
  return { label: translate(known.label), detail: translate(known.detail), values: new Map(values) }
}
