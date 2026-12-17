/**
 * The codes of the conversation component's expected failures, each thrown as a `HarnessError` (dsh-error-handling).
 * Every code the component throws is defined here, once.
 * @module
 */

/** The conversation asked for is no longer on the canvas. */
export const OA_CHAT_NOT_FOUND = 'OA_CHAT_NOT_FOUND'
/** The conversation's content would not take what was added to it. */
export const OA_CHAT_UNSUPPORTED_ATTACH = 'OA_CHAT_UNSUPPORTED_ATTACH'
/** A content provider or a conversation target type of that id is already registered. */
export const OA_CHAT_ALREADY_EXISTS = 'OA_CHAT_ALREADY_EXISTS'
/** The conversation is still being opened. */
export const OA_CHAT_CONFLICT = 'OA_CHAT_CONFLICT'
/** A new conversation has no workspace to go into. */
export const OA_CHAT_WORKSPACE_UNAVAILABLE = 'OA_CHAT_WORKSPACE_UNAVAILABLE'
/** The Host has not sent the content deadline, as a synced config field may be left unsent. */
export const OA_CHAT_CONFIG_UNAVAILABLE = 'OA_CHAT_CONFIG_UNAVAILABLE'
