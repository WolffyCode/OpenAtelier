import { z } from '../schema.ts'
import { methods } from '../methods.ts'
import { parsePreferencesFeed, preferenceBatch } from '../preferences.ts'
import { receipt } from '../records.ts'
import { parse } from '../validation.ts'

export const preferences = {
  [methods.readPreferences]: { input: z.tuple([]), output: parsePreferencesFeed, noInput: true },
  [methods.editPreferences]: {
    input: z.tuple([preferenceBatch]), output: (value: unknown) => parse(receipt, value), noInput: false,
  },
}
