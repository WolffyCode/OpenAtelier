import { localWorker } from '@openatelier/backend-core-guard'
import type { ProcessHost, LaunchSettings } from '../src/index.ts'

/** One application of its own: the daemon ends with it. */
export function localHost(dataRoot: string): ProcessHost {
  const worker = localWorker(dataRoot)
  return { ...worker, release: worker.stop }
}

/** Only serializable inputs cross the test parent's private pipe. */
export interface FixtureSettings {
  dataRoot: string
  workspacePath: string
  environment: LaunchSettings['environment']
  providers: NonNullable<LaunchSettings['agents']['providers']>
}
