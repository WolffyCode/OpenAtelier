/** The backend over a runtime that a suite runs itself. */
import { Context } from '@deepseek-ai/cordis'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { HostBackend, HostId } from '@openatelier/backend-contract'
import type { Runtime } from '@openatelier/paseo-runtime'
import { borrowKernel } from '../../src/borrowed-kernel.ts'
import { createHooks } from '../../src/hooks/index.ts'
import { createAdapters } from '../../src/passthrough/adapters.ts'
import { isPrivateFile } from '../../src/private-files.ts'
import { OaBackend } from '../../src/service.ts'
import { Windows } from '../../src/windows.ts'

/**
 * @param runtime - what runs the paseo service, as the suite has it.
 * @param hostId - this computer.
 * @param home - the folder of the paseo service.
 * @returns the calls of this computer.
 */
export function backendOf(runtime: object, hostId: HostId, home: string): HostBackend {
  // The suites run the real client and type only what they use of it.
  const kernel = borrowKernel(runtime as Runtime<DaemonClient>, home)
  const backend = new OaBackend(new Context(), {
    hostId, kernel, hooks: createHooks({ eachMs: 2_000, togetherMs: 5_000 }), windows: new Windows(), backlogLimit: 10_000,
    adapters: createAdapters((cwd, path) => isPrivateFile(home, cwd, path)), tellFailed: () => {},
  })
  return backend.host(hostId)
}
