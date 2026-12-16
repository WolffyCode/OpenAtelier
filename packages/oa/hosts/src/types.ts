/**
 * Host identity types shared by the Host and browser programs; types only.
 * @module @openatelier/hosts/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** The stable id of one host. Only this package's Host half issues it (in `<OA_DATA_ROOT>/oa/host.json`); others read it. */
export type HostId = Branded<'openatelier.hostId'>

/** One row of the host list. */
export interface HostEntry {
  readonly id: HostId
  readonly name: string
  /** Whether this is the host the window is connected to. */
  readonly isLocal: boolean
  readonly online: boolean
}
