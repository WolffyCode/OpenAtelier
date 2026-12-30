/** The last choices, in the format and with the merge rules of the Paseo App (create-agent-preferences). */
import type { Json } from '@openatelier/contracts-plugin'
import { BackendError } from './errors.ts'
import { json } from './layout.ts'
import { receipt } from './records.ts'
import { z, id } from './schema.ts'

const options = z.record(z.string(), z.custom<Json>(value => json(value)))
const choices = z.strictObject({
  model: z.string().optional(),
  mode: z.string().optional(),
  thinkingByModel: z.record(z.string(), z.string()).optional(),
  options: options.optional(),
})
const directory = z.string().startsWith('/').refine(value => !value.includes('\0'))
const recentLimit = 10

export const preferences = z.strictObject({
  provider: z.string().optional(),
  providerPreferences: z.record(z.string(), choices).optional(),
  recentDirectories: z.array(directory).max(recentLimit).optional(),
})
export type Preferences = z.infer<typeof preferences>

const edit = z.union([
  /** The provider becomes the last one used. A null mode or option is forgotten. Everything left out stays. */
  z.strictObject({ provider: z.string().min(1), updates: choices.extend({ mode: z.string().nullable().optional() }) }),
  /** The folder comes first among the recent ones. */
  z.strictObject({ directory }),
])
export type PreferenceEdit = z.infer<typeof edit>
export const preferenceBatch = z.strictObject({
  pageId: id, sequence: z.int().positive(), baseRevision: z.int().nonnegative(), edits: z.array(edit).min(1),
})
export type PreferenceBatch = z.infer<typeof preferenceBatch>

const feed = receipt.extend({ records: preferences })
export type PreferencesFeed = z.infer<typeof feed>

export function parsePreferencesFeed(input: unknown): PreferencesFeed {
  const result = feed.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data
}

type Choices = z.infer<typeof choices>

function merge(existing: Choices, updates: Extract<PreferenceEdit, { provider: string }>['updates']): Choices {
  const next: Choices = { ...existing }
  if (updates.model !== undefined) next.model = updates.model
  if (updates.mode === null) delete next.mode
  else if (updates.mode !== undefined) next.mode = updates.mode
  if (updates.thinkingByModel) next.thinkingByModel = { ...existing.thinkingByModel, ...updates.thinkingByModel }
  if (updates.options) {
    const merged = { ...existing.options, ...updates.options }
    next.options = Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null))
  }
  return next
}

/** @returns The choices after these edits, in arrival order. The page and the backend both use it. */
export function applyPreferences(records: Preferences, edits: readonly PreferenceEdit[]): Preferences {
  let next = records
  for (const change of edits) {
    if ('directory' in change) {
      const others = (next.recentDirectories ?? []).filter(path => path !== change.directory)
      next = { ...next, recentDirectories: [change.directory, ...others].slice(0, recentLimit) }
      continue
    }
    const { provider, updates } = change
    const known = next.providerPreferences ?? {}
    next = { ...next, provider, providerPreferences: { ...known, [provider]: merge(known[provider] ?? {}, updates) } }
  }
  return next
}
