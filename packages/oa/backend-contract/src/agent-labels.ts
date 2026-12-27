/**
 * How Paseo's labels say which conversation opened another, and which window shows it. Taken from Paseo v0.22.4
 * `packages/protocol/src/agent-labels.ts` (Apache-2.0), as the interface may not run a Paseo package.
 */

const PARENT_SERVER_ID_LABEL = 'paseo.parent-server-id'
const PARENT_AGENT_ID_LABEL = 'paseo.parent-agent-id'
const OPEN_AGENT_TAB_LABEL_PREFIX = 'paseo.open-agent-tab.'

/** A conversation and the paseo service it is on. */
export interface AgentAddress {
  readonly serverId: string
  readonly agentId: string
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Names the label by which a window says that it shows a conversation. Paseo keeps a conversation that is shown when it
 * puts away the one that opened it.
 * @param clientId - the window's own id.
 * @returns the label; its value is `true` or `false`.
 */
export function getOpenAgentTabLabel(clientId: string): string {
  return `${OPEN_AGENT_TAB_LABEL_PREFIX}${clientId}`
}

/**
 * Reads which conversation opened another.
 * @param labels - the labels of the one that was opened.
 * @param serverId - the paseo service it is on; labels that name none mean the same.
 * @returns the one that opened it, or null for one that stands on its own.
 */
export function getParentAddressFromLabels(
  labels: Readonly<Record<string, unknown>> | null | undefined, serverId: string,
): AgentAddress | null {
  const agentId = textOf(labels?.[PARENT_AGENT_ID_LABEL])
  if (agentId === '') return null
  return { serverId: textOf(labels?.[PARENT_SERVER_ID_LABEL]) || serverId, agentId }
}
