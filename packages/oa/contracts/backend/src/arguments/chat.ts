import { z } from '../schema.ts'
import { methods } from '../methods.ts'

export const chat = { [methods.bootstrap]: z.tuple([]) }
