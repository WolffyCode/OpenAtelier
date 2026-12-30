// Adapted from OpenAtelier 7875abbc, apps/desktop/src/update-error.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import type { DesktopUpdateState } from './ipc.ts'

export function downloadFailureDetails(error: unknown): Pick<DesktopUpdateState, 'downloadFailure'> {
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return {}
  const code = error.code
  if (code === 'ERR_CHECKSUM_MISMATCH') return { downloadFailure: 'integrity' }
  const kind = code === 'ENOSPC' ? 'space' : ['EACCES', 'EPERM', 'EROFS'].includes(code) ? 'permission' : code === 'EBUSY' ? 'busy' : undefined
  return kind ? { downloadFailure: kind } : {}
}
