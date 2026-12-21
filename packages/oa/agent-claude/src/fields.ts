/** Reading Claude Code's JSON, whose shape is never taken for granted. */

/** The fields of a JSON object. */
export type Fields = Readonly<Record<string, unknown>>

/** @param value Untrusted JSON.
 * @returns Its fields, none when it is no object.
 */
export function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

/** @param value Untrusted JSON.
 * @returns Its items, none when it is no list.
 */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}
