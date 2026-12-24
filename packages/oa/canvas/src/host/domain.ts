/** The `openatelier_canvas` domain declaration (0310 §3.1). Host only. */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { canvasDefaultsSchema, canvasRecordSchema, cardRecordSchema, componentRecordSchema } from '../records.ts'

/** One record per document, so a bad record is set aside without taking its card or the canvas with it. */
export const canvasDomain = defineDomain({
  name: 'openatelier_canvas',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: {
    canvases: { valueSchema: canvasRecordSchema },
    cards: { valueSchema: cardRecordSchema },
    components: { valueSchema: componentRecordSchema },
    defaults: { valueSchema: canvasDefaultsSchema },
  },
})
