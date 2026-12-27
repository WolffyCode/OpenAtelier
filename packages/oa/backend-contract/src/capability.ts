/** The abilities plugins offer to agents and to the `oa` command. */
import type { HostId, PluginId } from './ids.ts'
import type { JsonValue } from './paseo.ts'

/** A JSON Schema document. */
export type JsonSchema = Readonly<Record<string, JsonValue>>

/** `read` changes nothing, `safe` loses nothing, `destructive` may lose something, `privileged` needs the user's grant. */
export type CapabilityTier = 'read' | 'safe' | 'destructive' | 'privileged'

/** Who calls. The backend fills it in; no caller states it. It says who it was and is no proof of a right. */
export type Caller = { readonly hostId: HostId } & (
  | { readonly kind: 'person' }
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'plugin'; readonly pluginId: PluginId }
)

/** An ability as the list shows it. */
export interface CapabilityEntry {
  /** Such as `terminal.capture`: `oa terminal capture` on the command line, `terminal_capture` as a tool. */
  readonly name: string
  readonly description: string
  readonly input: JsonSchema
  readonly output: JsonSchema
  readonly tier: CapabilityTier
  /** One that runs in a window fails with `oa/window-needed` while none is open. */
  readonly runsIn: 'background' | 'window'
  /** Whether it answers with several values over time. */
  readonly streams?: true
  readonly owner: 'paseo' | PluginId
}

/** An ability as a plugin registers it. The backend fills in the owner. */
export interface Capability extends Omit<CapabilityEntry, 'owner'> {
  /**
   * @param input - fits the `input` schema.
   * @param call - who calls, and a signal that aborts when they give up or are gone.
   * @returns what fits the `output` schema, or each such value in turn.
   */
  run(
    input: JsonValue, call: { readonly caller: Caller; readonly signal: AbortSignal },
  ): Promise<JsonValue> | AsyncIterable<JsonValue>
}
