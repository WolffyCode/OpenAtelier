/** The one place that words an agent's modes and the switch to plan first, never by the agent. */
import type { ModeEntry } from '@openatelier/agent-contracts/public'
import type { ModesKey } from './locales.ts'

/** What a mode is called, and what it does in the words of the interface. */
export interface ModeWords {
  readonly label: string
  readonly detail: string
}

/**
 * Say what a mode is called and what the agent does in it.
 * @param mode - one of an agent's modes.
 * @param translate - copy of the modes.
 * @returns the words; a mode nothing is known of keeps the agent's own, with a warning.
 */
export function modeWords({ standing, label, description }: ModeEntry, translate: (key: ModesKey) => string): ModeWords {
  if (standing !== undefined) return { label: translate(`level.${standing.level}`), detail: translate(`practice.${standing.practice}`) }
  return { label, detail: [description, translate('unknown')].filter(line => line !== '').join('\n') }
}

/**
 * Say what planning first is called and what the agent does then, the same for every agent.
 * @param translate - copy of the modes.
 * @returns the words.
 */
export function planningWords(translate: (key: ModesKey) => string): ModeWords {
  return { label: translate('planning'), detail: translate('planning.detail') }
}
