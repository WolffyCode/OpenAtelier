/** Files written by the shell, the daemon or a previous runtime are untrusted until each field is checked. */

/** Arrays pass, since every caller then finds its named fields missing and rejects the value.
 * @param value Parsed JSON value.
 * @returns Whether named fields can be read from the value.
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** @param text JSON document.
 * @returns The top-level object or array, or undefined for a scalar or null.
 */
export function parseObject(text: string): Record<string, unknown> | undefined {
  const value: unknown = JSON.parse(text)
  return isObject(value) ? value : undefined
}
