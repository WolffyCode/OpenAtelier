/** Failures the directory projects to its public codes. The message stays in the Host log. */
import type { FailureCode } from '@openatelier/agent-contracts/public'

/** A provider failure with a stable public category. */
export class ProviderFailure extends Error {
  readonly code: FailureCode

  /** @param code Public category.
   * @param message Host-only diagnostic.
   * @param options Underlying cause.
   */
  constructor(code: FailureCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.code = code
  }
}
