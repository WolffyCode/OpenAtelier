/** Host half of the notices: it keeps what the user set about them; the notices themselves are the browser's. */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_OUTSIDE_MODE, OUTSIDE_MODES, type OutsideMode } from './settings.ts'

/** What the user set about notices, kept by the Host. */
export interface Config {
  /** The kinds turned off: their notices are only recorded. */
  muted: Volatile<readonly string[]>
  /** Which notices go to the system while no window is in front. */
  system: Volatile<OutsideMode>
}

/** Live preferences, projected to the browser. */
export const Config = z.object({
  muted: z.array(z.string()).default([]).volatile(),
  system: z.union([...OUTSIDE_MODES]).default(DEFAULT_OUTSIDE_MODE).volatile(),
})

/**
 * Leave the form of these settings to the page the browser half draws.
 * @param ctx - Host plugin scope.
 * @param _config - what the user set; only the browser reads it.
 */
export function apply(ctx: Context, _config: Config): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
