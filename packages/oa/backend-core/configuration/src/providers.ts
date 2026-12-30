import { z } from 'zod'
import { BackendError } from '@openatelier/contracts-backend'

const reserved = new Set(['copilot', 'opencode', 'pi', 'omp', 'mock', 'mock-slow', 'acp', 'constructor'])
const providerId = z.string().max(256).regex(/^[a-z][a-z0-9-]*$/u).refine(id => !reserved.has(id))

const selection = z.strictObject({
  id: providerId,
  family: z.enum(['claude', 'codex']),
  model: z.string().min(1).refine(value => !/\p{Cc}/u.test(value)).nullable().optional(),
}).refine(({ id, family }) => id === family || (id !== 'claude' && id !== 'codex'))

export type ProviderSelection = z.infer<typeof selection>

/** Explicit selections restrict IDs, never the models or the number of profiles per family. */
export function parseProviderSelections(input: unknown): ProviderSelection[] | undefined {
  if (input === undefined) return
  const result = z.array(selection).min(1).safeParse(input)
  if (!result.success || new Set(result.data.map(item => item.id)).size !== result.data.length) {
    throw new BackendError('oa:error.invalid', '提供方选择无效或编号重复。')
  }
  return result.data
}
