import type { CapabilityTable } from './capabilities/index.ts'
import { chat } from './capabilities/chat.ts'
import { files } from './capabilities/files.ts'
import { layout } from './capabilities/layout.ts'
import { preferences } from './capabilities/preferences.ts'

export const protocol = 'oa:1'

const rows = { ...chat, ...layout, ...preferences, ...files } satisfies CapabilityTable
type Rows = typeof rows
export const methods = Object.freeze(Object.fromEntries(
  Object.entries(rows).map(([name, row]) => [name, row.id]),
) as { [K in keyof Rows]: Rows[K]['id'] })

export const capabilities = Object.freeze(Object.fromEntries(
  Object.values(rows).map(row => [row.id, row]),
) as { [R in Rows[keyof Rows] as R['id']]: R })
