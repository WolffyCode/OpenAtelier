type LaunchCode = `oa:launch.${'unsaved' | 'unresponsive' | 'kept' | 'busy' | 'replaced' | 'failed'}`

/** Only trusted user-facing text and machine-readable codes may cross the launcher boundary. */
export class GuardError extends Error {
  readonly code: LaunchCode
  constructor(message: string, code: LaunchCode = 'oa:launch.failed') {
    super(message)
    this.code = code
  }
}

export function problem(error: unknown) {
  return { error: failure(error), code: error instanceof GuardError ? error.code : 'oa:launch.failed' }
}

export function failure(error: unknown): string {
  if (error instanceof GuardError) return error.message
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && /^(?:E[A-Z0-9_]+|oa:[a-zA-Z0-9_.:-]+)$/.test(code) ? code : '启动或通信失败'
}
