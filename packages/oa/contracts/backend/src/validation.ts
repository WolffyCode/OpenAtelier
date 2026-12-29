/** JSON accepted from the browser and the public configuration summary. */
import { z } from 'zod'
import { BackendError } from './errors.ts'
import { providerId, providerSelection, consistentProviders } from './providers.ts'
import { methods, protocol } from './methods.ts'
import type { AgentHistory, Bootstrap, CallFrame, CallMethod, ClientFrame, LayoutSnapshot, Method, OpenFrame } from './types.ts'

const id = z.string().min(1).max(256).regex(/^[^\s\p{Cc}]+$/u)
const agent = z.uuid()

const text = z.string().max(1_048_576).refine(value => value.trim().length > 0)
const cursor = z.strictObject({ epoch: id, seq: z.int().nonnegative() })

const bootstrap = z.strictObject({
  instanceId: id,
  status: z.enum(['oa:connecting', 'oa:ready', 'oa:offline']),
  workspace: z.strictObject({ id, cwd: z.string().refine(value => value.trim().length > 0) }).nullable(),
  providers: z.array(providerSelection.extend({ available: z.boolean() })).max(2),
}).refine(value => value.status !== 'oa:ready' || value.workspace !== null)
  .refine(value => consistentProviders(value.providers))

// Bound the encoded document including JSON escaping, before it enters an 8 MiB frame.
const layout = z.string().min(2).max(7 * 1024 * 1024).refine((value) => {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 7 * 1024 * 1024) return false
  try {
    const document = JSON.parse(value)
    return typeof document === 'object' && document !== null && !Array.isArray(document)
  } catch {
    return false
  }
})
const layoutWrite = z.strictObject({ instanceId: id, workspaceId: id, revision: z.int().nonnegative(), layout })
const layoutSnapshot = layoutWrite.extend({ layout: layout.nullable() })
  .refine(value => (value.revision === 0) === (value.layout === null))
const history = z.strictObject({
  agents: z.array(z.strictObject({
    id: agent, title: z.string().max(2048).nullable(), provider: providerId, parentAgentId: agent.optional(),
  })).max(2000),
}).refine(({ agents }) => {
  const known = new Set(agents.map(item => item.id))
  return known.size === agents.length && agents.every(({ id, parentAgentId }) =>
    !parentAgentId || (id !== parentAgentId && known.has(parentAgentId)))
})

const create = z.strictObject({
  agentId: agent, provider: providerId, workspaceId: id, initialPrompt: text, idempotencyKey: id, clientMessageId: id,
})
const page = { limit: z.int().min(1).max(200), projection: z.literal('projected'), wholeTurns: z.literal(true) }
const fetchOptions = z.discriminatedUnion('direction', [
  z.strictObject({ ...page, direction: z.literal('tail') }),
  z.strictObject({ ...page, direction: z.literal('after'), cursor }),
])
const decision = z.union([
  z.strictObject({ behavior: z.literal('allow') }),
  z.strictObject({ behavior: z.literal('deny') }),
])

function call<M extends CallMethod, A extends z.ZodType>(method: M, args: A) {
  return z.strictObject({ type: z.literal('oa:call'), requestId: id, method: z.literal(method), args })
}

const calls = z.discriminatedUnion('method', [
  call(methods.bootstrap, z.tuple([])),
  call(methods.loadLayout, z.tuple([])),
  call(methods.saveLayout, z.tuple([layoutWrite])),
  call(methods.history, z.tuple([])),
  call(methods.create, z.tuple([create])),
  call(methods.get, z.tuple([z.strictObject({ agentId: agent })])),
  call(methods.send, z.tuple([agent, text, z.strictObject({ messageId: id })])),
  call(methods.cancel, z.tuple([agent])),
  call(methods.fetch, z.tuple([agent, fetchOptions])),
  call(methods.respond, z.tuple([agent, id, decision])),
])

// Check the original keys before record parsing can discard a special property.
const cursors = z.unknown().refine(value =>
  typeof value === 'object' && value !== null && Object.keys(value).length === 1,
).pipe(z.record(agent, cursor))
const watch = z.union([
  z.tuple([z.tuple([agent])]),
  z.tuple([z.tuple([agent]), z.strictObject({ cursors })]),
])

const frames = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('oa:hello'), protocol: z.literal(protocol) }),
  calls,
  z.strictObject({
    type: z.literal('oa:stream.open'), subscriptionId: id, method: z.literal(methods.watch), args: watch,
  }),
  z.strictObject({ type: z.literal('oa:stream.close'), subscriptionId: id }),
])

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data
}

/**
 * @param input - Decoded JSON from the browser.
 * @returns A validated frame. The connection owner still checks identity and object access.
 */
export function parseClientFrame(input: unknown): ClientFrame {
  const frame = parse(frames, input)
  if (frame.type === 'oa:stream.open') {
    const [[agentId], options] = frame.args
    if (options && !Object.hasOwn(options.cursors, agentId)) throw new BackendError('oa:error.invalid')
  }
  return frame
}

/**
 * @param input - Proposed public summary.
 * @returns A summary without private configuration. Extra fields fail the entire request.
 */
export function parseBootstrap(input: unknown): Bootstrap {
  return parse(bootstrap, input)
}

/** Validate the storage envelope, leaving interpretation of the document to the canvas. */
export function parseLayoutSnapshot(input: unknown): LayoutSnapshot {
  return parse(layoutSnapshot, input)
}

/** Only the fields needed to select a conversation may cross the wire. */
export function parseAgentHistory(input: unknown): AgentHistory {
  return parse(history, input)
}

/**
 * @param method - Validated capability name.
 * @returns Whether losing a receipt leaves a potentially committed operation.
 */
export function isWrite(method: Method): boolean {
  return method === methods.saveLayout || method === methods.create || method === methods.send
    || method === methods.cancel || method === methods.respond
}

/**
 * @param frame - A validated request to authorize.
 * @returns The requested agent ID, including a proposed creation ID, or undefined for a workspace operation.
 */
export function targetAgent(frame: CallFrame | OpenFrame): string | undefined {
  switch (frame.method) {
    case methods.bootstrap:
    case methods.loadLayout:
    case methods.saveLayout:
    case methods.history: return undefined
    case methods.create:
    case methods.get: return frame.args[0].agentId
    case methods.watch: return frame.args[0][0]
    case methods.send:
    case methods.cancel:
    case methods.fetch:
    case methods.respond: return frame.args[0]
  }
}
