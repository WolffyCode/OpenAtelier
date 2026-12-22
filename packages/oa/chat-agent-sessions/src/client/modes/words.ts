/** The one place that words an agent's modes, by their level and never by the agent. */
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
export function modeWords({ standing, planning, label, description }: ModeEntry, translate: (key: ModesKey) => string): ModeWords {
  if (standing !== undefined) return { label: translate(`level.${standing.level}`), detail: translate(`practice.${standing.practice}`) }
  if (planning === true) return { label: translate('planning'), detail: translate('planning.detail') }
  return { label, detail: [description, translate('unknown')].filter(line => line !== '').join('\n') }
}
