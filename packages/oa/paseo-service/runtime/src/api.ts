/** Process-local access for the backend core. */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { ProviderOverride } from '@getpaseo/protocol/provider-config'

/** Trusted backend inputs. Derived profiles carry credentials only in their adapter-specific env. */
export interface PaseoRuntimeOptions {
  dataRoot: string
  workspacePath: string
  environment: NodeJS.ProcessEnv
  providers: Record<string, ProviderOverride>
  /** Shared startup and connection deadline in milliseconds. Defaults to 30 seconds. */
  timeoutMs?: number
}

/** The runtime owns the client. Drop subscriptions when ended aborts and reconnect before issuing further calls. */
export interface PaseoConnection {
  readonly client: DaemonClient
  readonly ended: AbortSignal
  readonly serverId: string
  readonly workspaceId: string
}

/** One owned daemon process and at most one connected client. */
export interface PaseoRuntime {
  readonly status: 'connecting' | 'online' | 'offline' | 'closed'
  /**
   * @param signal Cancels this wait alone.
   * @returns The shared verified connection, starting the private service on demand.
   */
  connect(signal?: AbortSignal): Promise<PaseoConnection>
  /** @returns Shutdown confirmation. No further connections are accepted. */
  close(): Promise<void>
}

type Code = 'oa:runtime.configuration' | 'oa:runtime.occupied' | 'oa:runtime.version' |
  'oa:runtime.identity' | 'oa:runtime.timeout' | 'oa:runtime.connection' |
  'oa:runtime.capability' | 'oa:runtime.workspace' | 'oa:runtime.closed' | 'oa:runtime.shutdown'

/** Only the failure category crosses the package boundary. Supervisor errors can contain raw logs. */
export class PaseoRuntimeError extends Error {
  readonly code: Code
  constructor(code: Code, message: string = code) {
    super(message)
    this.code = code
  }
}
