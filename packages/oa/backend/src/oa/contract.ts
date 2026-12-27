/** The list of abilities and the way in for the `oa` command. `oa/index.ts` implements it. */
import type { Context } from '@deepseek-ai/cordis'
import type {
  Capability, CapabilityEntry, FetchAgentResult, MutableDaemonConfig, MutableDaemonConfigPatch, PluginId, WindowTarget,
} from '@openatelier/backend-contract'
import type { Kernel } from '../kernel/contract.ts'

/** What the other parts of the backend hand to this one. */
export interface OaParts {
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

/** The abilities of every plugin and of Paseo. */
export interface Oa {
  /**
   * @param plugin - whose ability it is.
   * @param capability - one whose name nobody has yet.
   * @returns takes it out again.
   */
  register(plugin: PluginId, capability: Capability): () => void
  /** @returns every ability there is now. */
  list(): readonly CapabilityEntry[]
}

/**
 * Writes `run/backend.json` and takes commands from `oa`. Its end is registered on the context: the file and the sockets go
 * with the plugin.
 */
export type StartOa = (ctx: Context, parts: OaParts) => Oa
