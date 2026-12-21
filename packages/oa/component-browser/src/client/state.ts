/**
 * The state of a browser tab as the canvas keeps it: the kernel's navigation record, checked. A record of any other shape
 * is a broken tab; no older shape is read.
 * @module
 */
import type { BrowserTabState } from './kernel/BrowserPersistence.ts'
import { MAX_BROWSER_URL_LENGTH } from './kernel/url.ts'
import { z } from 'zod'

const address = z.strictObject({
  kind: z.enum(['https', 'http']),
  url: z.string().min(1).max(MAX_BROWSER_URL_LENGTH),
  title: z.string(),
})
const revision = z.int().min(0)
const navigation = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('empty') }),
  z.strictObject({ status: z.literal('loading'), revision }),
  z.strictObject({ status: z.literal('known'), revision }),
  z.strictObject({ status: z.literal('unknown'), revision }),
])

/**
 * What a tab of kind `openatelier.browser` keeps: the addresses it went through, where it stands and its last request.
 * The canvas keeps the record as JSON and holds a kind to it (`jsonOf` in packages/oa/canvas/src/client/canvas-model.ts):
 * a field nothing was asked for is absent, never present with no value, which is what `exactOptional` says.
 */
export const browserStateSchema: z.ZodType<BrowserTabState> = z.strictObject({
  entries: z.array(address),
  index: z.int().min(-1),
  request: z.strictObject({ revision, target: address }).exactOptional(),
  navigation,
})
