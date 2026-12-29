/** Only guard-owned text and machine-readable codes may cross the launcher boundary. */
export class GuardError extends Error {}

export function failure(error: unknown): string {
  if (error instanceof GuardError) return error.message
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && /^(?:E[A-Z0-9_]+|oa:[a-zA-Z0-9_.:-]+)$/.test(code) ? code : '启动或通信失败'
}
