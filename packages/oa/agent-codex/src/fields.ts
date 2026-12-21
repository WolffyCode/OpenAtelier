/** Reading what Codex and the daemon report, whose shape is never taken for granted. */

/** The fields of a JSON or TOML table. */
export type Fields = Readonly<Record<string, unknown>>

/** @param value Untrusted value.
 * @returns Its fields, none when it is no object.
 */
export function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

/** @param value Untrusted value.
 * @returns Its items, none when it is no list.
 */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/** @param value Untrusted value.
 * @returns The text, or undefined when it is none or only blanks.
 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}
