/** Process-local access for the backend core. */
import type { Distribution } from './distribution.ts'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { creationChannel } from './creation.ts'
import type { ProviderOverride } from '@getpaseo/protocol/provider-config'
import type { PersistedConfig } from '@getpaseo/server'

export interface ProcessIdentity { pid: number; started: string }

/** Holds the daemon's process on behalf of the backend, which may come and go while the daemon runs. */
export interface ProcessHost {
  get(): Promise<ProcessIdentity | null>
  /** Resolves once the program is ready. The input travels privately and is never logged. */
  start(program: { node?: string; program: string; env: Record<string, string>; args: string[]; input: string }): Promise<ProcessIdentity>
  /** Resolves once the process is gone. */
  stop(): Promise<void>
  /** This backend is leaving. Stops the daemon only if nothing else keeps it. */
  release(): Promise<void>
}

/** Where a CLI keeps its configuration. Only paths, as the environment names them. */
export interface CliLocations { HOME?: string; CLAUDE_CONFIG_DIR?: string; CODEX_HOME?: string }

/** Resolved on takeover and for a fresh launch, not for every client. */
export interface LaunchSettings {
  distribution?: Distribution
  environment: Readonly<Record<string, string>>
  // The source uses the provider override format, before the server resolves commands into adapter settings.
  agents: Omit<NonNullable<PersistedConfig['agents']>, 'providers'> & { providers: Record<string, ProviderOverride> }
  appendSystemPrompt?: string
  providerSource?: string
  /** Of every provider in the source, including those that do not run. Their credentials are there all the same. */
  accounts?: CliLocations[]
  dictation?: boolean
  voiceMode?: boolean
}

/** Trusted backend inputs for one installation. */
export interface PaseoRuntimeOptions {
  host: ProcessHost
  dataRoot: string
  workspacePath: string
  build?: string
  launch(fresh?: boolean): Promise<LaunchSettings>
  /** Safe, public diagnostics only. Clear after recovery. */
  deferred?(reason?: string): void
  /** Shared startup and connection deadline in milliseconds. Defaults to 30 seconds. */
  timeoutMs?: number
}

/** The runtime owns the client. Drop subscriptions when ended aborts and reconnect before issuing further calls. */
export interface PaseoConnection {
  readonly client: DaemonClient
  readonly observeCreation: ReturnType<ReturnType<typeof creationChannel>['bind']>
  readonly ended: AbortSignal
  readonly serverId: string
  /**
   * The default workspace for new conversations, looked up again on every call because its folder can come and go.
   * Rejects with `oa:runtime.workspace` while the folder is unusable. Nothing else about the connection depends on it.
   */
  workspace(): Promise<{ id: string; cwd: string }>
}

/** One daemon process with independently owned clients. */
export interface PaseoRuntime {
  readonly status: 'connecting' | 'online' | 'offline' | 'closed'
  /** Warm the private daemon without reserving a client. */
  start(): Promise<void>
  /**
   * @param signal Cancels this wait alone.
   * @param owner Lifetime of the caller. Omit for a client owned by the runtime itself.
   * @returns The verified connection for this caller, starting the private service on demand.
   */
  connect(signal?: AbortSignal, owner?: AbortSignal): Promise<PaseoConnection>
  /** Admit an entire backend operation before cutover or once the new service is ready. Never replay it. */
  request<T>(run: () => Promise<T>): Promise<T>
  /** Closes every client and releases the host. No further connections are accepted. */
  close(): Promise<void>
}

type Code = 'oa:runtime.installation' | 'oa:runtime.replaced' | 'oa:runtime.configuration' | 'oa:runtime.occupied' | 'oa:runtime.version' |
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
