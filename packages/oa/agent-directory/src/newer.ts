/** Whether a newer version may take the place of the one in use without the user looking at it. */
import { isDeepStrictEqual } from 'node:util'
import type { NewerVersion } from '@openatelier/agent-contracts/extensions'
import type { Staged } from './plugin-copies.ts'
import type { PluginPackage } from './plugin-package.ts'

/** What of a package matters for that. */
type Effects = Pick<PluginPackage, 'runs' | 'allows'>

/** A staged copy, and the version it is to replace. */
export interface Replacement {
  /** The fingerprint of the version in use. */
  readonly kept: string
  /** The fingerprint of the version the user has seen. */
  readonly agreed: string | undefined
  readonly copy: Staged
  /** Where the version in use is. */
  readonly inUse: string
  readonly read: (directory: string) => Promise<Effects>
}

/** Compares what two versions run, reach and allow.
 * @param replacement The new version and the one in use.
 * @returns What the new one does, when that differs and the user has not seen it. A version in use that cannot be read any
 * more differs from every other.
 */
export async function newerThan({ kept, agreed, copy, inUse, read }: Replacement): Promise<NewerVersion | undefined> {
  if (copy.fingerprint === kept || copy.fingerprint === agreed) return undefined
  const { runs, allows } = await read(copy.directory)
  const before = await read(inUse).catch(() => undefined)
  if (before !== undefined && isDeepStrictEqual([before.runs, before.allows], [runs, allows])) return undefined
  return { fingerprint: copy.fingerprint, runs, allows }
}
