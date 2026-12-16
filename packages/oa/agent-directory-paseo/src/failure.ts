/** Failures the directory projects to its public codes. The message stays in the Host log. */
import type { FailureCode } from '@openatelier/agent-contracts/public'

/** How a failure came about. */
export interface FailureOptions extends ErrorOptions {
  /** Whether what the failure was concluded from has been replaced since, such as an account read a refresh replaced.
   * Such a failure is no longer the answer, so a request does not report it.
   */
  readonly isOutdated?: () => boolean
}

/** A provider failure with a stable public category. */
export class ProviderFailure extends Error {
  readonly code: FailureCode
  readonly isOutdated: () => boolean

  /** @param code Public category.
   * @param message Host-only diagnostic.
   * @param options Underlying cause, and what the failure was concluded from.
   */
  constructor(code: FailureCode, message: string, options: FailureOptions = {}) {
    super(message, options)
    this.code = code
    this.isOutdated = options.isOutdated ?? (() => false)
  }
}
