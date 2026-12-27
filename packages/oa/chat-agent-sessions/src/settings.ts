/** What the user set about conversations, shared by both halves of the plugin. */

/** The profile entry the plugin is mounted under, which is the namespace its settings are kept in. */
export const SETTINGS_NAMESPACE = 'oa-chat-agent-sessions'

/** This plugin's part of the user's settings. */
export interface ConversationPreferences {
  /** A message sent into a turn takes its place. It says so of those that DSH's own preference has steer the turn. */
  readonly interrupts: boolean
  /** Show each new reasoning block open until the reader closes it. */
  readonly autoExpandReasoning?: boolean
  /** Ctrl or Cmd is required for sending. */
  readonly modEnter: boolean
}
