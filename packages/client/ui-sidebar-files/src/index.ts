/** Host Loader entry declaring where the browser draws files; the tree itself belongs to the Client. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { SidebarFilesConfig } from './types.ts'

/** Browser placement synced to the Client. */
export type Config = SidebarFilesConfig

/** The Sidebar browses files unless the deployment leaves it out, and leaves hidden entries out unless it lists them. */
export const Config = z.object({
  sidebar: z.boolean().default(true).volatile(),
  showHidden: z.boolean().default(false).volatile(),
})

/**
 * Register the browser plugin without Host behavior; the Loader validates the entry's Config.
 * @param _ctx - Host context; unused.
 * @param _config - validated Config; unused on the Host.
 */
export function apply(_ctx: Context, _config: Config): void {}
