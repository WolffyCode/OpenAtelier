import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import { syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceNavigationConfig } from '../src/types.ts'

/**
 * @param hostNavigation - delegate requests when true, otherwise use the main view.
 * @returns a complete browser configuration for the mounted Workspace plugin.
 */
export function navigationConfig(hostNavigation = false): SyncedConfig<WorkspaceNavigationConfig> {
  return syncedConfig({ recentViewLimit: 10, hostNavigation, hostNavigationTimeoutMs: 10000 })
}
