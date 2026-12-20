/**
 * The list of the tree: only the rows in sight are drawn (decision 198), in the order and with the content the model
 * gives. Each row's height is fixed by its kind, so the list never measures them.
 * @module
 */
import { useEffect, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { TreeKey, TreeRow, TreeModel } from '@openatelier/chat-tree-model'
import { TreeRowView, type RowEnv } from './rows.tsx'
import css from './tree.module.css'

/** A row (decision 194 item 7). */
const ROW_PX = 28
/** The gap above every section header but the first (v1 tree.module.css `.sectionHeader:not(:first-child)`). */
const SECTION_GAP_PX = 12
/** Rows drawn past each edge of the viewport, so a short scroll shows no blank. */
const OVERSCAN_ROWS = 8
/** How long a row just added stays lit (v1 `@keyframes flash`). */
const FLASH_MS = 1000
/** The model's tree is at most this deep (decision 198); a walk up stops there even on broken data. */
const ANCESTOR_WALK_MAX = 32

function rowAt(model: TreeModel, index: number): TreeRow | undefined {
  return model.rows(index, index + 1)[0]
}

function hasGapAbove(row: TreeRow | undefined, index: number): boolean {
  return row?.type === 'section' && index > 0
}

/**
 * Whether a row's root sits under a project: a conversation there starts in the project name's column (3.2).
 * @param model - the tree's model.
 * @param row - the row.
 * @returns true when the nearest project or section above it is a project.
 */
function isUnderProject(model: TreeModel, row: TreeRow): boolean {
  let parent = row.parentKey
  for (let step = 0; parent !== undefined && step < ANCESTOR_WALK_MAX; step++) {
    const above = rowAt(model, model.indexOf(parent))
    if (above === undefined || above.type === 'section') return false
    if (above.type === 'project') return true
    parent = above.parentKey
  }
  return false
}

/**
 * @param props.model - the tree's model.
 * @param props.rowCount - how many rows the list has now.
 * @param props.focus - the keyboard's row, kept in sight.
 * @param props.scroller - the element that scrolls.
 * @param props.env - what every row needs; `flashing` is filled in here.
 * @returns the list.
 */
export function TreeList({ model, rowCount, focus, scroller, env }: {
  readonly model: TreeModel
  readonly rowCount: number
  readonly focus: TreeKey | null
  readonly scroller: HTMLDivElement
  readonly env: Omit<RowEnv, 'flashing'>
}) {
  const [flashing, setFlashing] = useState<TreeKey | null>(null)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scroller,
    estimateSize: index => ROW_PX + (hasGapAbove(rowAt(model, index), index) ? SECTION_GAP_PX : 0),
    getItemKey: index => rowAt(model, index)?.key ?? index,
    overscan: OVERSCAN_ROWS,
  })
  useEffect(() => model.onEvent((event) => {
    if (event.type !== 'reveal' && event.type !== 'added') return
    virtualizer.scrollToIndex(event.index, { align: 'auto' })
    if (event.type === 'added') setFlashing(event.key)
  }), [model, virtualizer])
  useEffect(() => {
    if (flashing === null) return undefined
    const timer = setTimeout(() => { setFlashing(null) }, FLASH_MS)
    return () => { clearTimeout(timer) }
  }, [flashing])
  useEffect(() => {
    if (focus === null) return
    const index = model.indexOf(focus)
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' })
  }, [model, virtualizer, focus])
  const items = virtualizer.getVirtualItems()
  const first = items[0]?.index ?? 0
  const rows = model.rows(first, (items.at(-1)?.index ?? first - 1) + 1)
  const rowEnv: RowEnv = { ...env, flashing }
  return (
    <div className={css.list} style={{ height: virtualizer.getTotalSize() }}>
      {items.map((item) => {
        const row = rows[item.index - first]
        if (row === undefined) return null
        return (
          <div
            key={item.key}
            className={css.slot}
            data-gap={hasGapAbove(row, item.index)}
            style={{ transform: `translateY(${item.start}px)` }}
          >
            <TreeRowView row={row} env={rowEnv} isUnderProject={row.type === 'node' && isUnderProject(model, row)} />
          </div>
        )
      })}
    </div>
  )
}
