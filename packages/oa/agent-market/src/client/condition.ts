/** How a thing is doing, in one line. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MarketJob } from '../types.ts'
import type { Thing } from './things.ts'

/** A line about a thing that stands in place of its description. */
export interface Condition {
  readonly tone: 'bad' | 'warn' | 'plain'
  readonly text: string
}

type Words = TranslateNS<'oaAgentMarket'>

/** @param job - a job. @param t - the copy. @returns what it does now, or why it failed. */
export function jobWords({ kind, phase, percent = 0, failure = 'unknown' }: MarketJob, t: Words): string {
  if (phase === 'failed') return t(kind === 'add' ? 'job.addFailed' : 'job.updateFailed', { reason: t(`failure.${failure}`) })
  if (phase === 'queued') return t('job.queued')
  return phase === 'downloading' ? t('job.downloading', { percent }) : t('job.checking')
}

/**
 * Name what a server needs, in a list.
 * @param needs - what it needs.
 * @returns their names.
 */
export function namesOf(needs: readonly { readonly name: string }[]): string {
  return needs.map(({ name }) => name).join(', ')
}

/**
 * What there is to say about something that was added.
 * @param thing - the thing.
 * @param t - the copy.
 * @returns the line; undefined when all is well.
 */
export function stateOf({ added }: Thing, t: Words): Condition | undefined {
  if (added === undefined) return undefined
  if (added.status === 'missing') return { tone: 'bad', text: t('state.missing') }
  if (added.status === 'invalid') return { tone: 'bad', text: t('state.invalid') }
  if (added.missing.length > 0) return { tone: 'warn', text: t('state.needs', { names: namesOf(added.missing) }) }
  if (added.hasNewContent) return { tone: 'warn', text: t('state.newContent') }
  if (added.news?.isGone === true) return { tone: 'warn', text: t('state.gone') }
  return added.news?.newer === undefined ? undefined : { tone: 'warn', text: t('state.differs') }
}

/**
 * What a card says in place of the description.
 * @param thing - the thing.
 * @param job - what is being done about it.
 * @param t - the copy.
 * @returns the line; undefined for the description.
 */
export function conditionOf(thing: Thing, job: MarketJob | undefined, t: Words): Condition | undefined {
  if (job !== undefined) return { tone: job.phase === 'failed' ? 'bad' : 'plain', text: jobWords(job, t) }
  return stateOf(thing, t)
}
