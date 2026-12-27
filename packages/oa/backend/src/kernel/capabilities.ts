/** What the shared connection says it can handle. */
import type { DaemonClientConfig } from '@getpaseo/client/internal/daemon-client'

/**
 * What Paseo's own interface adds to the client's defaults (paseo v0.22.4 `packages/app/src/runtime/host-runtime.ts`).
 * Paseo holds things back from a connection that lacks them: conversations without a project leave the list, a workspace is
 * archived without a word on what is lost, and an archived subtask of a CLI is reported as removed.
 */
export const interfaceCapabilities = {
  projectless_workspaces: true,
  workspace_archive_warnings: true,
  provider_subagent_archive: true,
} as const satisfies DaemonClientConfig['capabilities']
