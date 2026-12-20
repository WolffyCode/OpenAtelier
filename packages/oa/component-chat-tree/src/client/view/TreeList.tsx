/**
 * The list of the tree: only the rows in sight are drawn (decision 198), in the order and with the content the model
 * gives. Each row's height is fixed by its kind, so the list never measures them.
 * @module
 */
import { useEffect, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { TreeKey, TreeModel } from '@openatelier/chat-tree-model'
import { TreeRowView, type RowEnv } from './rows.tsx'
import { useTreeDrag } from './drag.ts'
import css from './tree.module.css'

/** A row (decision 194 item 7). */
export const ROW_PX = 28
/** The gap above every section header but the first (v1 tree.module.css `.sectionHeader:not(:first-child)`). */
export const SECTION_GAP_PX = 12
/** The smaller group label and its top margin on the archive page (对话树目录 16). */
const ARCHIVE_GROUP_LABEL_PX = 22
const ARCHIVE_GROUP_GAP_PX = 8
/** Rows drawn past each edge of the viewport, so a short scroll shows no blank. */
const OVERSCAN_ROWS = 8
/** How long a row just added stays lit (v1 `@keyframes flash`). */
const FLASH_MS = 1000
function hasGapAbove(type: string | undefined, index: number): boolean {
  return type === 'section' && index > 0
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
  const drag = useTreeDrag(model, scroller, () => { env.rest(null, null) })
  const [flashing, setFlashing] = useState<TreeKey | null>(null)
  const invalid = env.editing?.error ? env.editing : null
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scroller,
    estimateSize: (index) => {
      const type = model.rowInfo(index)?.type
      if (env.archived && type === 'section') return ARCHIVE_GROUP_LABEL_PX + ARCHIVE_GROUP_GAP_PX
      return ROW_PX + (hasGapAbove(type, index) ? SECTION_GAP_PX : 0)
    },
    getItemKey: index => model.rowInfo(index)?.key ?? index,
    overscan: OVERSCAN_ROWS,
  })
  useEffect(() => {
    if (!invalid) virtualizer.measure()
  }, [invalid, virtualizer])
  useEffect(() => model.onEvent((event) => {
    if (event.type === 'detached') {
      setFlashing(model.getSnapshot().focus)
      return
    }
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
  const projects = rows.findIndex(row => row.type === 'section' && row.section === 'projects')
  const start = projects >= 0 ? projects : rows.findIndex(row => row.type === 'project' || row.type === 'emptyProjects')
  const next = rows.findIndex((row, i) => i > start && row.type === 'section')
  const last = next >= 0 ? next - 1 : rows.length - 1
  const top = items[start]?.end
  const bottom = items[last]?.end
  return (
    <div className={css.list} data-drag={drag.dragging} style={{ height: virtualizer.getTotalSize() }}>
      {drag.folder && top !== undefined && bottom !== undefined &&
        <div data-directory-target="" className={css.directoryTarget} style={{ top: top - ROW_PX, height: bottom - top + ROW_PX }} />}
      {items.map((item) => {
        const index = item.index - first
        const row = rows[index]
        if (row === undefined) return null
        return (
          <div
            key={item.key}
            {...drag.bind(row.key, start >= 0 && index >= start && index <= last)}
            data-index={item.index}
            ref={invalid?.key === row.key ? virtualizer.measureElement : undefined}
            className={css.slot}
            data-gap={!env.archived && hasGapAbove(row.type, item.index)}
            style={{ transform: `translateY(${item.start}px)` }}
          >
            <TreeRowView row={row} env={rowEnv} isUnderProject={model.rowInfo(item.index)?.underProject === true} />
            {invalid?.key === row.key && (
              <div className={css.fieldError} role="alert">
                {invalid.error === 'duplicate' ? env.t('operation.duplicate', { name: invalid.text.trim() }) : env.t('operation.empty')}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
