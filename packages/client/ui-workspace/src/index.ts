/**
 * Workspace picker plugin, node half. The browser half ships via
 * exports["./client"], discovered through the package.json dsh.client
 * declaration. The Host behavior is this plugin's configuration: its volatile
 * fields are the live values the browser receives through its synced Config.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { WorkspaceNavigationConfig } from './types.ts'

/** Live Workspace navigation preferences; the browser receives them through its synced Config. */
export type Config = WorkspaceNavigationConfig

/** Live Workspace navigation preferences projected to the browser. */
export const Config = z.object({
  hostNavigation: z.boolean().default(false).volatile(),
  hostNavigationTimeoutMs: z.natural().default(10000).volatile(),
  recentViewLimit: z.natural().default(10).volatile(),
})

/**
 * The Loader validates navigation preferences and sends the volatile fields to the browser.
 * @param _ctx - Host plugin scope.
 * @param _config - preferences consumed by the browser.
 */
export function apply(_ctx: Context, _config: Config): void {}
