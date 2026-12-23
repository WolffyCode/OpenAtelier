/** Per-surface browsing, separate from the Session's choice. */
import { resolvePath, usable, withModel, type Cli, type Recall } from './catalog.ts'
import type { Choice, Column, Item, Key, Picker, Row } from './types.ts'

const COLUMNS: readonly Column[] = ['cli', 'supplier', 'model', 'strength']

/** A cursor survives refreshes independently of the effective selection. */
export type Cursor = Pick<Picker, 'path' | 'column' | 'showsOfficial'>

/** Values supplied by the session when resolving a cursor. */
export interface Browse {
  clis: readonly Cli[]
  current: Choice | null
  host: string
  recall: Recall
  draft: boolean
  canCarry: boolean
  /** Whether another CLI can take over a conversation that already started. */
  canSwitch: boolean
}

function row(item: Item, selected?: string): Row {
  const isSelected = item.id === selected
  return {
    id: item.id, label: item.label, isSelected,
    ...item.icon ? { icon: item.icon } : {},
    ...item.detail ? { detail: item.detail } : {},
    isDisabled: false, isWarning: false,
  }
}

/**
 * Build the roster even when the picker cannot open.
 * @param facts - session catalog.
 * @param path - highlighted selection.
 * @returns one row per enabled CLI.
 */
export function roster(facts: Browse, path: Choice | null) {
  return facts.clis.map(cli => ({
    ...row(cli, path?.cliId),
    isDisabled: !usable(cli) || (!facts.draft && !facts.canSwitch && cli.id !== facts.current?.cliId),
    ...cli.availability === 'not-connected' ? { notConnected: true as const } : {},
    isWarning: cli.login === 'unknown', ...cli.detail ? { problem: cli.detail } : {},
  }))
}

function visibleSuppliers(cli: Cli, showsOfficial: boolean, facts: Browse) {
  if (showsOfficial || !cli.suppliers.some(entry => !entry.official)) return cli.suppliers
  const current = facts.current
  return cli.suppliers.filter(entry => !entry.official ||
    (!facts.draft && current?.cliId === cli.id && current.supplierId === entry.id))
}

function firstPath(cli: Cli, showsOfficial: boolean, facts: Browse) {
  return facts.recall.restore(facts.host, { ...cli, suppliers: visibleSuppliers(cli, showsOfficial, facts) })
}

/**
 * Derive the four lists, preserving provider scope even for duplicate model IDs.
 * @param cursor - local navigation.
 * @param facts - current Session and available routes.
 * @returns a snapshot of this picker.
 */
export function pickerOf(cursor: Cursor, facts: Browse): Picker {
  const { showsOfficial } = cursor
  const { cli } = resolvePath(facts.clis, cursor.path)
  const visible = cli ? visibleSuppliers(cli, showsOfficial, facts) : []
  const selected = visible.find(entry => entry.id === cursor.path.supplierId)
  const path = cli && !selected ? firstPath(cli, showsOfficial, facts) ?? cursor.path : cursor.path
  const supplier = visible.find(entry => entry.id === path.supplierId)
  const model = supplier?.models.find(item => item.id === path.modelId)
  const active = facts.current
  const sameCli = active?.cliId === path.cliId
  const sameSupplier = sameCli && active.supplierId === path.supplierId
  const rows = {
    cli: roster(facts, path),
    supplier: visible.map(entry => ({
      ...row(entry, path.supplierId),
      ...entry.problem ? { problem: entry.problem, detail: entry.problem } : {},
      official: entry.official, isDisabled: entry.status === 'unavailable', isWarning: entry.status === 'warning',
    })),
    model: (supplier?.models ?? []).map(item => row(item, path.modelId)),
    strength: (model?.strengths ?? []).map(item => row(item, path.strengthId)),
  }
  let applies: Picker['applies'] = 'draft'
  if (!facts.draft) {
    applies = facts.canCarry ? 'switch' : 'switchWithoutContext'
    if (sameCli) applies = sameSupplier ? 'nextTurn' : 'otherSupplier'
  }
  return { ...cursor, path, rows, applies }
}

function pathThrough(cursor: Cursor, column: Column, id: string, facts: Browse) {
  const { path } = cursor
  if (column === 'cli') {
    if (path.cliId === id) return path
    if (facts.current?.cliId === id) return facts.current
    const next = facts.clis.find(cli => cli.id === id)
    if (!next) return null
    return firstPath(next, cursor.showsOfficial, facts)
  }
  const { cli, supplier } = resolvePath(facts.clis, path)
  if (!cli) return null
  if (column === 'supplier') {
    return id === path.supplierId ? path : facts.recall.restore(facts.host, cli, id)
  }
  if (column === 'model') return withModel(path, supplier?.models.find(item => item.id === id))
  return { ...path, strengthId: id }
}

function beside(cursor: Cursor, direction: number, facts: Browse): Cursor {
  const next = COLUMNS[COLUMNS.indexOf(cursor.column) + direction]
  if (!next) return cursor
  if (next === 'strength' && !resolvePath(facts.clis, cursor.path).model?.strengths?.length) return cursor
  return { ...cursor, column: next }
}

/** A click or Enter may commit, whereas arrow navigation never does. */
export type Movement = { cursor: Cursor | null; commit?: Choice }

/**
 * Select one row in its parent list.
 * @param picker - rendered rows.
 * @param target - clicked item.
 * @param facts - session inputs.
 * @returns next cursor and optional committed selection.
 */
export function pickRow(picker: Picker, target: { column: Column; id: string }, facts: Browse): Movement {
  const { column, id } = target
  if (!picker.rows[column].some(item => item.id === id && !item.isDisabled)) return { cursor: picker }
  const path = pathThrough(picker, column, id, facts)
  if (!path) return { cursor: picker }
  if (column === 'strength') return { cursor: null, commit: path }
  const at = { column, path, showsOfficial: picker.showsOfficial }
  if (column === 'model') return { cursor: beside(at, 1, facts), commit: path }
  return { cursor: at }
}

/**
 * Navigate without a DOM dependency.
 * @param picker - active list.
 * @param key - pressed key and focus.
 * @param facts - Session choices.
 * @returns null for unhandled gestures.
 */
export function navigate(picker: Picker, key: Key, facts: Browse): Movement | null {
  if (key.composing) return null
  const { column, rows } = picker
  if (key.key === 'Escape') return { cursor: null }
  if (key.key === 'ArrowLeft' || key.key === 'ArrowRight') {
    return { cursor: beside(picker, key.key === 'ArrowLeft' ? -1 : 1, facts) }
  }
  const items = rows[column].filter(item => !item.isDisabled)
  const index = items.findIndex(item => item.isSelected)
  if (key.key === 'Enter') {
    const selected = items[index]
    if (column === 'cli' || column === 'supplier') return { cursor: beside(picker, 1, facts) }
    if (!selected) return { cursor: picker }
    return pickRow(picker, { column, id: selected.id }, facts)
  }
  if (key.key !== 'ArrowUp' && key.key !== 'ArrowDown') return null
  const step = key.key === 'ArrowUp' ? -1 : 1
  const target = items[index < 0 ? 0 : index + step]
  if (!target) return { cursor: picker }
  const path = pathThrough(picker, column, target.id, facts) ?? picker.path
  return { cursor: { path, column, showsOfficial: picker.showsOfficial } }
}
