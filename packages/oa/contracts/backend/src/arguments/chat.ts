import { z } from 'zod'
import { methods } from '../methods.ts'
import { providerId } from '../providers.ts'

const id = z.string().min(1).max(256).regex(/^[^\s\p{Cc}]+$/u)
const agent = z.uuid()

const text = z.string().max(1_048_576).refine(value => value.trim().length > 0)
const cursor = z.strictObject({ epoch: id, seq: z.int().nonnegative() })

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

// Check the original keys before record parsing can discard a special property.
const cursors = z.unknown().refine(value =>
  typeof value === 'object' && value !== null && Object.keys(value).length === 1,
).pipe(z.record(agent, cursor))
const watch = z.union([
  z.tuple([z.tuple([agent])]),
  z.tuple([z.tuple([agent]), z.strictObject({ cursors })]),
]).transform((args, ctx) => {
  const [[agentId], options] = args
  if (options && !Object.hasOwn(options.cursors, agentId)) ctx.addIssue({ code: 'custom' })
  return args
})

export const chat = {
  [methods.bootstrap]: z.tuple([]),
  [methods.history]: z.tuple([]),
  [methods.create]: z.tuple([create]),
  [methods.get]: z.tuple([z.strictObject({ agentId: agent })]),
  [methods.send]: z.tuple([agent, text, z.strictObject({ messageId: id })]),
  [methods.cancel]: z.tuple([agent]),
  [methods.fetch]: z.tuple([agent, fetchOptions]),
  [methods.respond]: z.tuple([agent, id, decision]),
  [methods.watch]: watch,
}
