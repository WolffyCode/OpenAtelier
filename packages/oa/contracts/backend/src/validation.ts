import { z, id } from './schema.ts'
import { BackendError } from './errors.ts'
import { layoutView, type LayoutView } from './layout-data.ts'
import { protocol } from './methods.ts'
import type { Bootstrap } from './types.ts'

const bootstrap = z.strictObject({
  instanceId: id,
  status: z.enum(['oa:connecting', 'oa:ready', 'oa:offline']),
  workspace: z.strictObject({ id, cwd: z.string().refine(value => value.trim().length > 0) }).nullable(),
  defaultDirectory: z.string().startsWith('/').min(2).refine(value => !value.includes('\0')).optional(),
}).refine(value => (value.status === 'oa:ready' && value.workspace === null) === (value.defaultDirectory !== undefined))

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

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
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

/** Validate a single window's saved view independently from the shared canvas. */
export function parseLayoutView(input: unknown): LayoutView | null {
  return parse(layoutView.nullable(), input)
}
