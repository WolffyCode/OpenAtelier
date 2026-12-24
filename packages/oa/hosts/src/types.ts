/**
 * Host identity types shared by the Host and browser programs; types only.
 * @module @openatelier/hosts/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** The stable id of one host. Only this package's Host half issues it (in `<OA_DATA_ROOT>/oa/host.json`); others read it. */
export type HostId = Branded<'openatelier.hostId'>

/** What a host tells of the computer it runs on. A fact that could not be read is left out. */
export interface HostComputer {
  /** The version of OpenAtelier that runs there. */
  readonly version?: string
  /** The operating system as Node or the vendor names it: `macos`, `windows`, `linux`. */
  readonly system: string
  /** The product version of a Mac or Windows; the kernel's elsewhere. */
  readonly systemVersion?: string
  readonly processor?: string
  readonly memoryBytes?: number
  /** Absolute folder that holds the data and the logs. */
  readonly dataFolder: string
  /** The home of the user it runs as, for writing paths short. */
  readonly homeFolder: string
}
