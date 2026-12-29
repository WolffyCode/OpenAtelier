import { z, id } from './schema.ts'
import { BackendError } from './errors.ts'
import { layout, layoutWrite } from './document.ts'
import { protocol } from './methods.ts'
import type { Bootstrap, LayoutSnapshot } from './types.ts'

const bootstrap = z.strictObject({
  instanceId: id,
  status: z.enum(['oa:connecting', 'oa:ready', 'oa:offline']),
  workspace: z.strictObject({ id, cwd: z.string().refine(value => value.trim().length > 0) }).nullable(),
}).refine(value => value.status !== 'oa:ready' || value.workspace !== null)

const layoutSnapshot = layoutWrite.extend({ layout: layout.nullable() })
  .refine(value => (value.revision === 0) === (value.layout === null))

const frames = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('oa:ping') }),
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
