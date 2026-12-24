/**
 * What the Host tells the interface about its computer; types only.
 * @module @openatelier/power/types
 */

/** What this computer can be asked for. */
export interface PowerSupport {
  /** Whether it can be kept awake while work runs. */
  readonly canKeepAwake: boolean
}
