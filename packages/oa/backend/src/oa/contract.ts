/** The way in for the `oa` command. `oa/index.ts` implements it. */
import type { Context } from '@deepseek-ai/cordis'
import type { FetchAgentResult, MutableDaemonConfig, MutableDaemonConfigPatch, WindowTarget } from '@openatelier/backend-contract'
import type { Kernel } from '../kernel/contract.ts'

/** What the other parts of the backend hand to this one. */
export interface OaParts {
  /** The data folder of this channel. `run/backend.json` and `run/oa.sock` are in it. */
  readonly root: string
  readonly kernel: Kernel
  /** `config.get` and `config.patch` of the interface table: keys are masked and the locked fields refused. */
  readonly config: {
    get(): Promise<MutableDaemonConfig>
    patch(change: MutableDaemonConfigPatch): Promise<MutableDaemonConfig>
  }
  /**
   * `agents.get` of the interface table, for telling whether a caller's conversation exists.
   * @param agentId - what the caller's environment says.
   */
  getAgent(agentId: string): Promise<FetchAgentResult | null>
  /**
   * Hands it to the window that was used last, through `windows.watch`.
   * @param target - what to open.
   * @throws `oa/window-needed` when no window is open.
   */
  openInWindow(target: WindowTarget): void
}

/**
 * Writes `run/backend.json` and takes commands from `oa`. Its end is registered on the context: the file and the sockets go
 * with the plugin.
 */
export type StartOa = (ctx: Context, parts: OaParts) => void
