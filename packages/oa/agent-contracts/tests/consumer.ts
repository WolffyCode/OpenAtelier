import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ActivitySource } from '@deepseek-ai/dsh-workspace'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type * as OA from '@openatelier/agent-contracts/public'
import type * as Host from '@openatelier/agent-contracts/host'

declare const session: SessionId
declare const ref: OA.SessionRef
declare const directory: Host.Directory
declare const provider: Host.AgentProvider
declare const source: Host.ActivitySource
declare const signal: AbortSignal
declare const operationId: OA.OperationId

export const id: OaSessionId = ref.id
export const activity: ActivitySource = source
export const unregister: () => void = directory.registry.register(provider)
export const stream: AsyncIterable<OA.ConversationFrame> = directory.conversation.follow(ref, undefined, signal)
export const receipt: Promise<OA.SendReceipt> = directory.conversation.send(ref, {
  operationId, prompt: [{ type: 'text', text: 'Hello' }],
}, signal)
export const approve: OA.DecisionOption = { kind: 'allow_once', name: 'Allow', optionId: 'yes' }

// @ts-expect-error Engine identifiers cannot address arbitrary OpenAtelier Sessions.
export const invalidId: OaSessionId = session
// @ts-expect-error A provider-backed Session need not exist in the DSH store.
export const invalidSession: SessionId = ref.id
// @ts-expect-error Provider registration is private to the Host.
export type ClientRegistry = OA.ProviderRegistry
// @ts-expect-error A conversation has no provider management operations.
export type Register = OA.Conversation['register']
// @ts-expect-error A lasting approval says how far it reaches and what it covers.
export const always: OA.DecisionOption = { kind: 'allow_always', name: 'Always', optionId: 'always' }
// @ts-expect-error Provider metadata is outside the public text projection.
export const raw: OA.TextBlock = { type: 'text', text: 'Hello', _meta: {} }
// @ts-expect-error An operation id cannot be used to answer an interaction.
export const answer = directory.conversation.respond(ref, operationId, { kind: 'permission', optionId: 'yes' }, signal)

export const turnFailure: OA.ConversationItem = { kind: 'error', code: 'turn-failed', message: 'Model stopped' }
// @ts-expect-error A provider diagnostic cannot replace the public failure code.
export const rawTurnError: OA.ConversationItem = { kind: 'error', code: 'provider/internal', message: 'Model stopped' }

declare const native: Host.NativeRef
declare const input: OA.CreateInput
declare const atomic: Omit<Host.AgentProvider, 'configure'>
export const singleStep: Host.AgentProvider = atomic
export const configured: Promise<Host.NativeSession> | undefined = provider.configure?.(native, input, signal)
// @ts-expect-error A public Session reference cannot select a native target.
export const invalidTarget = provider.configure?.(ref, input, signal)
// @ts-expect-error A provider must return the actual Session after applying the requested choices.
export const invalidConfigure: Host.AgentProvider['configure'] = async () => ref
