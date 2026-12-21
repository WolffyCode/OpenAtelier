/** Marks this provider leaves in an agent's metadata for what the daemon's history does not tell, one key for each. */
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { AgentSnapshot } from './client.ts'

/** The metadata goes to every reader with each change of the agent, so it may not grow with the conversation forever. */
const keptMarks = 200

/** @param metadata The agent's metadata, whose keys are in the order they were first set.
 * @param prefix What the keys of this kind of mark begin with.
 * @param id What is marked.
 * @param value The mark.
 * @returns The change of the metadata that sets it and removes the oldest of its kind beyond the last two hundred.
 */
export function marked(
  metadata: AgentSnapshot['metadata'], prefix: string, id: string, value: JsonValue,
): Record<string, JsonValue> {
  const key = prefix + id
  const others = Object.keys(metadata ?? {}).filter(known => known.startsWith(prefix) && known !== key)
  const oldest = others.slice(0, Math.max(0, others.length + 1 - keptMarks))
  return { ...Object.fromEntries(oldest.map(known => [known, null])), [key]: value }
}
