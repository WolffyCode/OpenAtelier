import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { parseBootstrap } from '../validation.ts'

export const chat = {
  [methods.bootstrap]: { input: z.tuple([]), output: parseBootstrap, noInput: true },
  [methods.watchCreation]: { input: z.tuple([z.strictObject({
    kind: z.enum(['agent', 'workspace']), idempotencyKey: z.string().min(1).max(512),
  })]) },
}
