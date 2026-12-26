/** Host half: it keeps what the user set. The conversations are followed in the browser. */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'

/** What the user set about conversations, kept by the Host. */
export interface Config {
  /** See `ConversationPreferences.interrupts`. */
  interrupts: Volatile<boolean>
  /** See `ConversationPreferences.autoExpandReasoning`. */
  autoExpandReasoning: Volatile<boolean>
  /** See `ConversationPreferences.modEnter`. */
  modEnter: Volatile<boolean>
}

/** Live preferences, projected to the browser. */
export const Config = z.object({
  interrupts: z.boolean().default(false).volatile(),
  autoExpandReasoning: z.boolean().default(false).volatile(),
  modEnter: z.boolean().default(false).volatile(),
})

/**
 * Leave the form of these settings to the row the browser half draws.
 * @param ctx - Host plugin scope.
 * @param _config - what the user set; only the browser reads it.
 */
export function apply(ctx: Context, _config: Config): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
