// Adapted from OpenAtelier 7875abbc, apps/desktop/src/ipc.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import type { DesktopUpdateDetails } from '../../../../packages/oa/contracts/plugin/src/desktop-update.ts'
export type { DesktopUpdateFailureKind, DesktopUpdateDetails } from '../../../../packages/oa/contracts/plugin/src/desktop-update.ts'
export type DesktopUpdateSourceKind = DesktopUpdateDetails['source']

export interface DesktopUpdateState extends Omit<DesktopUpdateDetails, 'source' | 'failure'> {
  readonly message?: string
  readonly failedOperation?: 'check' | 'download' | 'install' | 'configuration'
  readonly downloadFailure?: 'space' | 'permission' | 'busy' | 'integrity'
  readonly signatureMismatch?: boolean
}

export const updateChannels = {
  status: 'oa:updates.status',
  changed: 'oa:updates.changed',
  check: 'oa:updates.check',
  download: 'oa:updates.download',
  cancel: 'oa:updates.cancel',
  install: 'oa:updates.install',
  reveal: 'oa:updates.reveal',
} as const
