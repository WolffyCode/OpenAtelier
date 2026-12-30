import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { fitsLayout } from '../document.ts'
import { layoutView } from '../layout-data.ts'
import { editBatch, receipt, parseLayoutFeed } from '../records.ts'
import { parse, parseLayoutView } from '../validation.ts'

export const layout = {
  [methods.readLayout]: { input: z.tuple([]), output: parseLayoutFeed, noInput: true },
  [methods.editLayout]: {
    input: z.tuple([editBatch]), fits: fitsLayout, output: (value: unknown) => parse(receipt, value), noInput: false,
  },
  [methods.lastView]: {
    input: z.union([z.tuple([]), z.tuple([layoutView])]), fits: fitsLayout,
    output: parseLayoutView, noInput: false,
  },
}
