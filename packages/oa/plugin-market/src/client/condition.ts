/** How a plugin is doing, in one line, and the one thing to do about it. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PluginJob } from '../types.ts'
import type { ShownPlugin } from './shown-plugin.ts'

/** A line about a plugin that stands in place of its description. */
export interface Condition {
  readonly tone: 'bad' | 'warn'
  readonly text: string
}

type Words = TranslateNS<'oaPluginMarket'>

/** @param job - a job. @returns whether it waits or runs. */
export function isBusy(job: PluginJob | undefined): boolean {
  return job !== undefined && job.phase !== 'failed'
}

/**
 * What a running job does now.
 * @param job - the job.
 * @param t - the copy.
 * @returns the words.
 */
export function progressWords({ phase, percent = 0 }: PluginJob, t: Words): string {
  switch (phase) {
    case 'queued': return t('phase.queued')
    case 'downloading': return t('phase.downloading', { percent })
    case 'checking': return t('phase.checking')
    case 'installing': return t('phase.installing')
    case 'removing': return t('phase.removing')
    case 'failed': return ''
  }
}

function failureWords(plugin: ShownPlugin, { kind, failure = 'unknown' }: PluginJob, t: Words): string {
  const reason = t(`failure.${failure}`)
  if (kind === 'remove') return t('failed.remove', { reason })
  return kind === 'update' ? t('failed.update', { version: plugin.installed?.version ?? '', reason }) : t('failed.install', { reason })
}

/**
 * What there is to say about how a plugin is doing.
 * @param plugin - the plugin.
 * @param job - what is going on with it.
 * @param t - the copy.
 * @returns the line; undefined when all is well or something is being done.
 */
export function conditionOf(plugin: ShownPlugin, job: PluginJob | undefined, t: Words): Condition | undefined {
  if (job?.phase === 'failed') return { tone: 'bad', text: failureWords(plugin, job, t) }
  if (job !== undefined) return undefined
  switch (plugin.installed?.problem?.kind) {
    case 'broken': return { tone: 'bad', text: t('problem.broken') }
    case 'incompatible': return { tone: 'warn', text: t(plugin.installed.update === undefined ? 'problem.incompatible' : 'problem.incompatible.update') }
    case 'restart': return { tone: 'warn', text: t('problem.restart') }
    case undefined: break
  }
  if (plugin.needsApp !== undefined && plugin.installed === undefined) return { tone: 'warn', text: t('needsApp', { version: plugin.needsApp }) }
  return undefined
}
