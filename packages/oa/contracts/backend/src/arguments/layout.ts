import { z } from 'zod'
import { methods } from '../methods.ts'
import { layoutWrite } from '../document.ts'

export const layout = {
  [methods.loadLayout]: z.tuple([]),
  [methods.saveLayout]: z.tuple([layoutWrite]),
}
