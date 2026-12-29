import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { layoutWrite } from '../document.ts'
import { parseLayoutSnapshot } from '../validation.ts'

export const layout = {
  [methods.loadLayout]: { input: z.tuple([]), output: parseLayoutSnapshot, noInput: true },
  [methods.saveLayout]: { input: z.tuple([layoutWrite]), output: parseLayoutSnapshot, noInput: false },
}
