/** Why a step of an installation ended, in the few kinds the pages have words for. @module */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ChangeResult, PluginInstallFailureKind } from '@deepseek-ai/dsh-plugin-manager/types'
import type { JobFailure } from '../types.ts'
import {
  OA_PLUGIN_DOWNLOAD_REFUSED, OA_PLUGIN_DOWNLOAD_STALLED, OA_PLUGIN_DOWNLOAD_TOO_LARGE, OA_PLUGIN_STEP_FAILED,
} from './error-codes.ts'

/** A step that ended with a reason to show. */
export class StepFailure extends HarnessError {
  /**
   * @param failure - the kind of reason.
   * @param detail - what the step said.
   */
  constructor(readonly failure: JobFailure, readonly detail: string) {
    super(detail, OA_PLUGIN_STEP_FAILED)
  }
}

/** The job was cancelled. */
export class StepCancelled extends HarnessError {
  /** Nothing is left of the job. */
  constructor() {
    super('The job was cancelled', OA_PLUGIN_STEP_FAILED)
  }
}

const OF_PACKAGE_MANAGER: Partial<Record<PluginInstallFailureKind, JobFailure>> = {
  'timeout': 'timeout', 'network': 'network', 'disk-full': 'disk-full', 'permission': 'permission', 'build-blocked': 'scripts', 'integrity': 'mismatch',
}
const OF_DOWNLOAD: Readonly<Record<string, JobFailure>> = {
  [OA_PLUGIN_DOWNLOAD_REFUSED]: 'network', [OA_PLUGIN_DOWNLOAD_STALLED]: 'timeout', [OA_PLUGIN_DOWNLOAD_TOO_LARGE]: 'mismatch',
}
const OF_SYSTEM: Readonly<Record<string, JobFailure>> = {
  ENOSPC: 'disk-full', EDQUOT: 'disk-full', EACCES: 'permission', EPERM: 'permission', EROFS: 'permission',
}

/**
 * Check what the package manager did.
 * @param result - its answer.
 * @throws a {@link StepFailure} or {@link StepCancelled} unless the change was made.
 */
export function assertDone({ application, error, packageResult }: ChangeResult): void {
  if (application === 'cancelled') throw new StepCancelled()
  if (application !== 'failed') return
  const detail = error?.diagnostic ?? packageResult?.output ?? error?.code ?? application
  if (error?.code === 'incompatible-version') throw new StepFailure('incompatible', detail)
  if (error?.code === 'unexpected-package' || error?.code === 'not-bundle') throw new StepFailure('mismatch', detail)
  const kind = packageResult?.kind
  throw new StepFailure(kind === undefined ? 'unknown' : OF_PACKAGE_MANAGER[kind] ?? 'unknown', detail)
}

/**
 * The reason to show for whatever ended a job.
 * @param error - what was thrown.
 * @returns the reason.
 */
export function failureOf(error: unknown): StepFailure {
  if (error instanceof StepFailure) return error
  const detail = error instanceof Error ? error.message : String(error)
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  // What `fetch` throws when the other side is out of reach is a bare TypeError.
  const failure = OF_DOWNLOAD[code] ?? OF_SYSTEM[code] ?? (error instanceof TypeError ? 'network' : 'unknown')
  return new StepFailure(failure, detail)
}
