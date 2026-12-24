/**
 * Whether work runs on this Host, and keeping its computer awake meanwhile.
 * @module @openatelier/power
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { KeepAwake } from './keep-awake.ts'
import { Power } from './remote.ts'
import { inspectTasks } from './running-tasks.ts'

export { countRunningChats, hasActiveTasks, inspectTasks, type RunningTasks } from './running-tasks.ts'
export type { PowerSupport } from './types.ts'

/** Comes with every Mac. */
const CAFFEINATE = '/usr/bin/caffeinate'
/** How long everybody who runs work has to answer one look. */
const ANSWER_MS = 10_000
const DEFAULT_CHECK_INTERVAL_MS = 30_000
const MIN_CHECK_INTERVAL_MS = 1000

/** Cordis plugin name. */
export const name = 'oaPower'
/** Everything that knows of running work. */
export const inject = ['agents', 'jobs', 'workspaceRegistry']

/** What the user chose, and how often to look. */
export interface Config {
  /** Keep the computer awake while work runs. The screen still turns off, and closing the lid still sleeps. */
  keepAwake: Volatile<boolean>
  /** Milliseconds between two looks at what runs. */
  checkIntervalMs: number
}

/** The user's choice is changed in the settings and applies at once. */
export const Config = z.object({
  keepAwake: z.boolean().default(false).volatile(),
  checkIntervalMs: z.natural().min(MIN_CHECK_INTERVAL_MS).default(DEFAULT_CHECK_INTERVAL_MS),
})

async function isBusy(ctx: Context): Promise<boolean> {
  const { busy, activity } = await inspectTasks(ctx, AbortSignal.timeout(ANSWER_MS))
  return busy || activity !== 'idle'
}

/** Only idle sleep is held off. The process ends by itself when this one is gone, however that came about. */
function caffeinate() {
  const holder = spawn(CAFFEINATE, ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
  holder.unref()
  return holder
}

/**
 * Tell windows what this computer can do, and hold it awake as the user chose.
 * @param ctx - deployment context.
 * @param config - the user's choice.
 */
export function apply(ctx: Context, config: Config): void {
  const canKeepAwake = process.platform === 'darwin' && existsSync(CAFFEINATE)
  new Power(ctx, { canKeepAwake })
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  if (!canKeepAwake) return
  const keepAwake = new KeepAwake({
    isWanted: () => config.keepAwake.get(),
    isBusy: () => isBusy(ctx),
    hold: caffeinate,
    checkIntervalMs: config.checkIntervalMs,
    warn: (message, error) => { ctx.logger.warn(message, error) },
  })
  ctx.effect(() => {
    keepAwake.refresh()
    return () => { keepAwake.dispose() }
  }, 'power: keep awake')
  ctx.on('loader/volatile-update', () => { keepAwake.refresh() })
}
