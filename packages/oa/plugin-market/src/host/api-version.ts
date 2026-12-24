/** The version of what OpenAtelier offers to plugins; a plugin names the range it works with. @module */
import { satisfies, validRange } from 'semver'

/** Additions raise the second number, changes of what is there the first. */
export const PLUGIN_API_VERSION = '1.0.0'

/**
 * Whether a plugin works with this application.
 * @param range - the versions of the plugin interface it names; a malformed range fits nothing.
 * @returns whether this one is among them.
 */
export function fitsThisApi(range: string): boolean {
  return validRange(range) !== null && satisfies(PLUGIN_API_VERSION, range)
}
