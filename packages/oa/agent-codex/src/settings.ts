/** The settings a user writes for one connection, as Codex takes them: in the connection's own home, or as overrides. */
import { misconfigured } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsOf, listOf } from '@openatelier/agent-directory/parsing'
import { parse } from 'smol-toml'
import { modeKeys } from './settings-file.ts'

/** @param text Settings of a connection as they are written.
 * @returns Them without what the mode of a conversation decides.
 * @throws When they are no TOML.
 */
export function settingsIn(text: string | undefined): Fields {
  if (text === undefined) return {}
  let parsed: Fields
  try {
    parsed = fieldsOf(parse(text))
  } catch (error) {
    throw misconfigured(`Its settings are no TOML: ${error instanceof Error ? error.message : String(error)}`)
  }
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => !modeKeys.has(key)))
}

/** @param value A value out of a TOML file.
 * @returns It on one line. A JSON string is a TOML basic string: both escape `"`, `\\` and control characters the same way.
 */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(',')}]`
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}=${inline(item)}`).join(',')}}`
  }
  return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

/** @param text Settings of Codex, a connection's or the user's own file.
 * @returns The variables they keep from the commands Codex runs; none for settings that cannot be read, which Codex tells of.
 */
export function withheldIn(text: string | undefined): readonly unknown[] {
  try {
    return listOf(fieldsOf(settingsIn(text).shell_environment_policy).exclude)
  } catch {
    // Codex refuses to start on such a file and says why.
    return []
  }
}

/** The user's own account keeps its home, so its settings only go with the start.
 * @param text Settings of the account as they are written.
 * @returns The overrides Codex is started with; none for settings that cannot be read.
 */
export function overridesOf(text: string | undefined): string[] {
  try {
    return Object.entries(settingsIn(text)).flatMap(([key, value]) => ['-c', `${key}=${inline(value)}`])
  } catch (error) {
    process.emitWarning(error instanceof Error ? error : String(error))
    return []
  }
}
