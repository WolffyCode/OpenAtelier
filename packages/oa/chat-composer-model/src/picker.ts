/** Per-surface browsing, separate from the Session's choice. */
import { resolvePath, usable, withModel, type Cli, type Recall } from './catalog.ts'
import type { Choice, Column, Item, Key, Mode, Picker, Row } from './types.ts'

const COLUMNS: readonly Column[] = ['cli', 'supplier', 'model', 'strength']
const SEARCH_FROM = 8

/** A cursor survives refreshes independently of the effective selection. */
export type Cursor = Pick<Picker, 'path' | 'query' | 'column'>

/** Values supplied by the session when resolving a cursor. */
export interface Browse {
  clis: readonly Cli[]
  current: Choice | null
  host: string
  recall: Recall
  draft: boolean
  modeChosen?: boolean
  canCarry: boolean
  /** Whether another CLI can take over a conversation that already started. */
  canSwitch: boolean
}

function row(item: Item, selected?: string, used?: string): Row {
  const isSelected = item.id === selected
  return {
    id: item.id, label: item.label, isSelected, isInUse: !isSelected && item.id === used,
    ...item.icon ? { icon: item.icon } : {},
    ...item.detail ? { detail: item.detail } : {},
    isDefault: false, isDisabled: false, isWarning: false,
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
    ...row(cli, path?.cliId, facts.current?.cliId),
    isDisabled: !usable(cli) || (!facts.draft && !facts.canSwitch && cli.id !== facts.current?.cliId),
    isWarning: cli.login === 'unknown', ...cli.detail ? { problem: cli.detail } : {},
  }))
}

/**
 * Derive the four lists, preserving provider scope even for duplicate model IDs.
 * @param cursor - local navigation.
 * @param facts - current Session and available routes.
 * @returns a snapshot of this picker.
 */
export function pickerOf(cursor: Cursor, facts: Browse): Picker {
  const { path, query, column } = cursor
  const { cli, supplier, model } = resolvePath(facts.clis, path)
  const active = facts.current
  const sameCli = active?.cliId === path.cliId
  const sameSupplier = sameCli && active.supplierId === path.supplierId
  const sameModel = sameSupplier && active.modelId === path.modelId
  const models = supplier?.models ?? []
  const wanted = query.trim().toLowerCase()
  const rows = {
    cli: roster(facts, path),
    supplier: (cli?.suppliers ?? []).map(entry => ({
      ...row(entry, path.supplierId, sameCli ? active.supplierId : undefined),
      ...entry.problem ? { problem: entry.problem, detail: entry.problem } : {},
      official: entry.official, isDisabled: entry.status === 'unavailable', isWarning: entry.status === 'warning',
    })),
    model: models.filter(item => item.label.toLowerCase().includes(wanted)).map(item => ({
      ...row(item, path.modelId, sameSupplier ? active.modelId : undefined),
      isDefault: item.id === supplier?.defaultModelId,
    })),
    strength: (model?.strengths ?? []).map(item => ({
      ...row(item, path.strengthId, sameModel ? active.strengthId : undefined),
      isDefault: item.id === model?.defaultStrengthId,
    })),
  }
  const trail = COLUMNS.slice(0, COLUMNS.indexOf(column)).flatMap(key =>
    rows[key].filter(item => item.isSelected))
  let applies: Picker['applies'] = 'draft'
  if (!facts.draft) {
    applies = facts.canCarry ? 'switch' : 'switchWithoutContext'
    if (sameCli) applies = sameSupplier ? 'nextTurn' : 'otherSupplier'
  }
  return { ...cursor, rows, applies, trail, hasSearch: models.length >= SEARCH_FROM }
}

const levels: readonly Mode['level'][] = ['ask-always', 'ask-beyond-workspace', 'reviewed', 'never-ask']

/**
 * Resolve permission from the conversation, including when a picker outlives a mode change.
 * @param choice - model route selected in the picker.
 * @param facts - latest conversation and catalog.
 * @returns a route with the same or stricter permission, or null if it cannot be represented.
 */
export function permittedRoute(choice: Choice, facts: Browse): Choice | null {
  const { current } = facts
  if (!current) return null
  const { modeId: _mode, ...route } = choice
  if (current.cliId === choice.cliId) {
    return current.modeId === undefined ? route : { ...route, modeId: current.modeId }
  }
  const source = resolvePath(facts.clis, current).cli
  const target = resolvePath(facts.clis, choice).cli
  if (!target) return null
  if (!target.modes.length && !target.defaultModeId && current.modeId === undefined) return route
  if (facts.draft && !facts.modeChosen && (current.modeId === undefined || current.modeId === source?.defaultModeId)) {
    const defaultMode = target.modes.find(mode => mode.id === target.defaultModeId)
    return defaultMode ? { ...route, modeId: defaultMode.id } : route
  }
  const level = source?.modes.find(mode => mode.id === current.modeId)?.level ?? 'ask-always'
  for (const allowed of levels.slice(0, levels.indexOf(level) + 1).reverse()) {
    const mode = target.modes.find(entry => entry.level === allowed)
    if (mode) return { ...route, modeId: mode.id }
  }
  return null
}

function pathThrough(cursor: Cursor, column: Column, id: string, facts: Browse) {
  const { path } = cursor
  if (column === 'cli') {
    if (path.cliId === id) return path
    if (facts.current?.cliId === id) return facts.current
    const next = facts.clis.find(cli => cli.id === id)
    const restored = next ? facts.recall.restore(facts.host, next) : null
    return restored && permittedRoute(restored, facts)
  }
  const { cli, supplier } = resolvePath(facts.clis, path)
  if (!cli) return null
  if (column === 'supplier') {
    const restored = id === path.supplierId ? path : facts.recall.restore(facts.host, cli, id)
    return restored && permittedRoute(restored, facts)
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
 * @param target - clicked item and layout.
 * @param facts - session inputs.
 * @returns next cursor and optional committed selection.
 */
export function pickRow(picker: Picker, target: { column: Column; id: string; single: boolean }, facts: Browse): Movement {
  const { column, id, single } = target
  if (!picker.rows[column].some(item => item.id === id && !item.isDisabled)) return { cursor: picker }
  const path = pathThrough(picker, column, id, facts)
  if (!path) return { cursor: picker }
  const query = column === 'cli' || column === 'supplier' ? '' : picker.query
  const at = { column, path, query }
  const cursor = single || column === 'model' ? beside(at, 1, facts) : at
  if (column === 'model' || column === 'strength') return { cursor, commit: path }
  return { cursor }
}

/**
 * Navigate without a DOM dependency.
 * @param picker - active list and search.
 * @param key - pressed key and focus.
 * @param facts - Session choices.
 * @returns null for unhandled gestures.
 */
export function navigate(picker: Picker, key: Key & { inSearch: boolean }, facts: Browse): Movement | null {
  if (key.composing) return null
  const { column, rows, query } = picker
  if (key.key === 'Escape') return { cursor: null }
  if (key.key === 'ArrowLeft' || key.key === 'ArrowRight') {
    if (key.inSearch && query) return null
    return { cursor: beside(picker, key.key === 'ArrowLeft' ? -1 : 1, facts) }
  }
  const items = rows[column].filter(item => !item.isDisabled)
  const index = items.findIndex(item => item.isSelected)
  if (key.key === 'Enter') {
    const selected = items[index]
    if (column === 'cli' || column === 'supplier') return { cursor: beside(picker, 1, facts) }
    if (!selected) return { cursor: picker }
    return pickRow(picker, { column, id: selected.id, single: false }, facts)
  }
  if (key.key !== 'ArrowUp' && key.key !== 'ArrowDown') return null
  const step = key.key === 'ArrowUp' ? -1 : 1
  const target = items[index < 0 ? 0 : index + step]
  if (!target) return { cursor: picker }
  const path = pathThrough(picker, column, target.id, facts) ?? picker.path
  const reset = column === 'cli' || column === 'supplier'
  return { cursor: { path, column, query: reset ? '' : query } }
}
