/** Host settings for the browser sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { SidebarRightConfig } from './types.ts'

/** Browser page command policy. */
export type Config = SidebarRightConfig

/** Desktop retains window closing unless the deployment owns page commands. */
export const Config = z.object({
  hostPageCommands: z.boolean().default(false).volatile(),
})

/** Declare the browser policy for Host validation and config documentation.
 * @param _ctx - Host context.
 * @param _config - Validated settings projected to the browser.
 */
export function apply(_ctx: Context, _config: Config): void {}
