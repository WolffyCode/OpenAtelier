import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { parse } from '../validation.ts'

const grant = z.strictObject({ ticket: z.string() })

export const files = {
  [methods.grantFile]: { input: z.tuple([]), output: (value: unknown) => parse(grant, value), noInput: true },
}
