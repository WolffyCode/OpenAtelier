/** JSON accepted from the browser and the public configuration summary. */
import { z, id, agent } from './schema.ts'
import { BackendError } from './errors.ts'
import { providerId, providerSelection, consistentProviders } from './providers.ts'
import { layout, layoutWrite } from './document.ts'
import { capabilities } from './capabilities/index.ts'
import { methods, protocol } from './methods.ts'
import type { AgentHistory, Bootstrap, CallFrame, LayoutSnapshot, Method, OpenFrame } from './types.ts'

const bootstrap = z.strictObject({
  instanceId: id,
  status: z.enum(['oa:connecting', 'oa:ready', 'oa:offline']),
  workspace: z.strictObject({ id, cwd: z.string().refine(value => value.trim().length > 0) }).nullable(),
  providers: z.array(providerSelection.extend({ available: z.boolean() })).max(2),
}).refine(value => value.status !== 'oa:ready' || value.workspace !== null)
  .refine(value => consistentProviders(value.providers))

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

const frames = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('oa:hello'), protocol: z.literal(protocol) }),
  z.strictObject({ type: z.literal('oa:call'), requestId: id, method: id, args: z.unknown() }),
  z.strictObject({
    type: z.literal('oa:stream.open'), subscriptionId: id, method: id, args: z.unknown(), pluginId: id.startsWith('oa:').optional(),
  }),
  z.strictObject({ type: z.literal('oa:stream.ack'), subscriptionId: id }),
  z.strictObject({ type: z.literal('oa:stream.close'), subscriptionId: id }),
  z.strictObject({ type: z.literal('oa:stream.send'), subscriptionId: id, value: z.unknown() }),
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
export function parseClientFrame(input: unknown) {
  return parse(frames, input)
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
  return 'write' in capabilities[method]
}

export function targetAgent(frame: CallFrame | OpenFrame): string | undefined {
  const row = capabilities[frame.method]
  if (!('target' in row)) return
  return row.target(frame.args[0] as Parameters<typeof row.target>[0])
}
