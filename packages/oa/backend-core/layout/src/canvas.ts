/** The data-root lease owns the shared canvas. A window's view has a separate file and no feed. */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { canvasCreated, markCanvasCreated } from '@openatelier/backend-core-configuration/root'
import { openRecords, privateFile } from '@openatelier/backend-core-records'
import {
  applyEdits, BackendError, methods, parseLayoutFeed, parseLayoutView,
  type Edit, type EditBatch, type LayoutData, type LayoutFeed, type LayoutRecord, type LayoutView, type OpenTabs, type Source,
} from '@openatelier/contracts-backend'

type Tab = Extract<LayoutRecord, { type: 'tab' }>
export type CanvasTabs = OpenTabs<Tab>

function initial(): LayoutData {
  const id = randomUUID()
  return [
    { id: 'layout', type: 'layout', primary: id },
    { id, type: 'canvas', name: '画布 1', color: 'purple', order: 0, extent: { mode: 'free' } },
  ]
}

function liveTabs({ records, revision }: LayoutFeed): CanvasTabs {
  const live = new Set<string>()
  const cards = new Set<string>()
  for (const row of records) if (row.type === 'canvas' && row.deletedAt === undefined) live.add(row.id)
  for (const row of records) {
    if (row.type === 'card' && row.closedAt === undefined && live.has(row.canvasId)) cards.add(row.id)
  }
  const tabs = records.filter((row): row is Tab => row.type === 'tab' && cards.has(row.cardId))
  return Object.freeze({ revision, tabs: Object.freeze(tabs) })
}

/**
 * @param dataRoot - Canonical directory protected by the backend lease.
 * @param hostId - Stable host ID from the root marker.
 * @returns Handlers and the terminal owner's committed tab list. Unknown tabs never authorize a shutdown.
 */
export function openCanvas(dataRoot: string, hostId: string) {
  const root = join(dataRoot, 'layout')
  mkdirSync(root, { mode: 0o700, recursive: true })
  const file = privateFile(root, 'canvas.json', 8 * 1024 * 1024)
  const view = privateFile(root, 'last-view.json', 7 * 1024 * 1024)
  const name = '画布存档 layout/canvas.json'
  const store = openRecords<LayoutData, Edit>(file, {
    name,
    initial() {
      if (canvasCreated(dataRoot)) throw new BackendError('oa:error.invalid', name + ' 不见了，请放回原来的文件。')
      return initial()
    },
    loaded: () => markCanvasCreated(dataRoot),
    parse: (records, revision) => parseLayoutFeed({ hostId, revision, records }).records,
    apply: applyEdits,
  })
  const source: Source<LayoutFeed> = {
    getSnapshot: () => ({ ...store.source.getSnapshot(), hostId }),
    subscribe: store.source.subscribe,
  }
  let tabs: CanvasTabs | null = null
  store.source.subscribe(() => { tabs = liveTabs(source.getSnapshot()) }, () => { tabs = null })
  const active: Source<CanvasTabs | null> = {
    getSnapshot: () => tabs,
    subscribe: changed => store.source.subscribe(changed, changed),
  }

  async function lastView(...args: [] | [LayoutView]) {
    if (args.length) {
      const next = parseLayoutView(args[0])
      try { view.write(JSON.stringify(next)) } catch (error) {
        if (error instanceof BackendError) throw error
        throw new BackendError('oa:error.unavailable')
      }
      return next
    }
    try {
      const body = view.read()
      if (body === undefined) return null
      return parseLayoutView(JSON.parse(body))
    } catch {
      // A missing or unusable view starts at the primary canvas.
      return null
    }
  }

  return {
    load: store.load,
    /** Includes the tabs of closed cards, because undoing brings one back before its record is saved. */
    tab: (id: string) => source.getSnapshot().records.find((row): row is Tab => row.type === 'tab' && row.id === id),
    openTabs: () => active,
    backend: {
      [methods.readLayout]() {
        store.load()
        return source
      },
      [methods.editLayout]: async (batch: EditBatch) => store.edit(batch),
      [methods.lastView]: lastView,
    },
  }
}
