import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { parseBootstrap } from '../validation.ts'

export const chat = { [methods.bootstrap]: { input: z.tuple([]), output: parseBootstrap, noInput: true } }
