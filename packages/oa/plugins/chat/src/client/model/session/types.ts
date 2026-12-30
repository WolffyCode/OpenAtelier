import type { AgentSnapshotPayload, Bootstrap, RemoteError, TabRecord } from '@openatelier/contracts-backend'

export type ChatTarget = NonNullable<TabRecord['target']>
export type ChatAddress = Pick<TabRecord, 'hostId' | 'target'>

export interface SessionState {
  /** The folder a new conversation was refused for. Nothing starts in it before the default one is looked up again. */
  refusedDirectory?: string | undefined
  /** The page host is independent of the service instance in bootstrap. */
  readonly hostId?: TabRecord['hostId']
  connection: Bootstrap['status']
  bootstrap: Bootstrap | null
  target: ChatTarget | null
  agent: AgentSnapshotPayload | null
  error: RemoteError | null
  restoring?: boolean
  restoreError?: RemoteError | null
}

export interface SessionCommands {
  refresh(): Promise<void>
  /** Restore an archived agent explicitly. Its next snapshot determines whether input is available. */
  restore(): Promise<void>
}
