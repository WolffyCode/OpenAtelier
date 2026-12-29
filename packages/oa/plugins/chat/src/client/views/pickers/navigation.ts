import {
  canSelectModel, canSelectProvider, type AgentModelDefinition, type AgentSelectOption, type ProviderSnapshotEntry,
} from '../../model/choices/catalog.ts'

const columns = ['cli', 'provider', 'model', 'thinking'] as const
type Column = typeof columns[number]
type Cursor = { column: Column; index: number }
type Rows = {
  cli: readonly (readonly ProviderSnapshotEntry[])[]
  provider: readonly ProviderSnapshotEntry[]
  model: readonly AgentModelDefinition[]
  thinking: readonly AgentSelectOption[]
}

function selectable(rows: Rows, column: Column, index: number): boolean {
  switch (column) {
    case 'cli': return rows.cli[index]?.some(canSelectProvider) ?? false
    case 'provider': {
      const entry = rows.provider[index]
      return entry !== undefined && canSelectProvider(entry)
    }
    case 'model': {
      const model = rows.model[index]
      return model !== undefined && canSelectModel(model)
    }
    case 'thinking': return rows.thinking[index] !== undefined
  }
}

function vertical(rows: Rows, cursor: Cursor, step: number): Cursor {
  const { column } = cursor
  const selected = selectable(rows, column, cursor.index)
  const direction = selected ? step : 1
  const start = selected ? cursor.index + step : 0
  for (let index = start; index >= 0 && index < rows[column].length; index += direction) {
    if (selectable(rows, column, index)) return { column, index }
  }
  return cursor
}

/** Arrow keys move only the preview; each column retains its own selection. */
export function movePicker(
  rows: Rows, cursor: Cursor, key: { key: string; isComposing?: boolean; search?: string },
  selected: Partial<Record<Column, number>> = {},
): Cursor | null {
  if (key.isComposing) return null
  if (key.key === 'ArrowUp') return vertical(rows, cursor, -1)
  if (key.key === 'ArrowDown') return vertical(rows, cursor, 1)
  if (key.search || (key.key !== 'ArrowLeft' && key.key !== 'ArrowRight')) return null
  const step = key.key === 'ArrowLeft' ? -1 : 1
  const column = columns[columns.indexOf(cursor.column) + step]
  if (!column || (column === 'thinking' && !rows.thinking.length)) return cursor
  return { column, index: selected[column] ?? -1 }
}
