/**
 * Schemas of the `openatelier_canvas` records (0310 §3.1), shared by Host storage and the browser; the record types are
 * in `./types`, where the Remote boundary can name them.
 * @module
 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/types'
import type { CanvasId, CanvasRecord, CardId, CardRecord, ComponentId, ComponentRecord } from './types.ts'

const canvasId = z.string().min(1).transform(brandString<CanvasId>)
const cardId = z.string().min(1).transform(brandString<CardId>)
const componentId = z.string().min(1).transform(brandString<ComponentId>)
const hostId = z.string().min(1).transform(brandString<HostId>)
const coordinate = z.number()
const extent = z.number().positive()

/** Validates a stored canvas. */
export const canvasRecordSchema: z.ZodType<CanvasRecord> = z.object({
  id: canvasId,
  name: z.string(),
  color: z.string(),
  order: z.number(),
  status: z.enum(['open', 'deleting']),
  deletingSince: z.number().exactOptional(),
}).strict()

/** Validates a stored card. */
export const cardRecordSchema: z.ZodType<CardRecord> = z.object({
  id: cardId,
  canvasId,
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  z: z.number(),
  selected: componentId.exactOptional(),
  status: z.enum(['pending', 'open', 'closed']),
  closedAt: z.number().exactOptional(),
}).strict()

/** Validates a stored component; `release` is required, so a record without it is invalid and set aside. */
export const componentRecordSchema: z.ZodType<ComponentRecord> = z.object({
  id: componentId,
  cardId,
  order: z.number(),
  kind: z.string().min(1),
  hostId: hostId.exactOptional(),
  state: z.json(),
  alias: z.string().exactOptional(),
  release: z.enum(['none', 'releasing', 'released']),
  releaseIdentity: z.string().exactOptional(),
}).strict()

/**
 * The only way to build a new component record: a new component never starts releasing.
 * @param fields - the component's placement, kind, host and state.
 * @returns the record to write.
 */
export function newComponentRecord(fields: Omit<ComponentRecord, 'release' | 'alias' | 'releaseIdentity'>): ComponentRecord {
  return { ...fields, release: 'none' }
}
