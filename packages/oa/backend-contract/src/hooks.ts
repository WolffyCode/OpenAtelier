/** What a backend plugin may add before a conversation is created or a message is sent. */
import type { AgentAttachment, CreateAgentRequestOptions } from './paseo.ts'

/** The fields of a new conversation that a plugin may set. Paseo keeps them, so they hold after a restart too. */
export type CreateFields = Pick<
  CreateAgentRequestOptions, 'provider' | 'systemPrompt' | 'mcpServers' | 'providerOptions' | 'metadata'
>

/**
 * Runs before a conversation is created or moves to another provider. When it fails, nothing is created.
 * @param options - the conversation as asked for, with what earlier plugins set.
 * @param signal - aborts when the time for it is over.
 * @returns the fields to set; those left out stay.
 */
export type BeforeCreate = (
  options: Readonly<CreateAgentRequestOptions>, signal: AbortSignal,
) => CreateFields | Promise<CreateFields>

/** What the user sends, as far as a plugin may change it. */
export interface OutgoingMessage {
  readonly text: string
  readonly attachments: readonly AgentAttachment[]
}

/**
 * Runs before a message is sent; a queued one passes once, as it enters the queue. When it fails, the message goes without
 * its changes.
 * @param input - the message, and its conversation unless the message creates it.
 * @param signal - aborts when the time for it is over.
 * @returns the message to send.
 */
export type BeforeSend = (
  input: { readonly agentId?: string; readonly message: OutgoingMessage }, signal: AbortSignal,
) => OutgoingMessage | Promise<OutgoingMessage>
