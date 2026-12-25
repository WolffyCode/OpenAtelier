/** Per-surface browsing, separate from the Session's choice. */
import { resolvePath, usable, withModel, type Cli, type Recall } from './catalog.ts'
import type { CliStep } from './hold.ts'
import type { Choice, Column, HandoverNote, Item, Key, Mode, Picker, Row } from './types.ts'

const COLUMNS: readonly Column[] = ['cli', 'supplier', 'model', 'strength']

/** A cursor survives refreshes independently of the effective selection. */
export type Cursor = Pick<Picker, 'path' | 'column'>

/** Values supplied by the session when resolving a cursor. */
export interface Browse {
  clis: readonly Cli[]
  current: Choice | null
  host: string
  recall: Recall
  draft: boolean
  modeChosen?: boolean
  /** Whether another CLI can take over a conversation that already started. */
  canSwitch: boolean
  /** Where the next message takes it already. */
  staged: Choice | null
  /** How much its agent left running. */
  tasks: number
}

function row(item: Item, selected?: string): Row {
  const isSelected = item.id === selected
  return {
    id: item.id, label: item.label, isSelected,
    ...item.icon ? { icon: item.icon } : {},
    ...item.detail ? { detail: item.detail } : {},
    isDisabled: false,
  }
}

/**
 * Build the roster even when the picker cannot open.
 * @param facts - session catalog.
 * @param path - highlighted selection.
 * @returns one row per CLI that is offered, and the conversation's own.
 */
export function roster(facts: Browse, path: Choice | null) {
  return facts.clis.filter(({ id, isUnlisted }) => !isUnlisted || id === facts.current?.cliId).map(cli => ({
    ...row(cli, path?.cliId),
    isDisabled: !usable(cli) || (!facts.draft && !facts.canSwitch && cli.id !== facts.current?.cliId),
    ...cli.availability === 'not-connected' ? { notConnected: true as const } : {},
    ...cli.detail ? { problem: cli.detail } : {},
  }))
}

/**
 * Tell whether somebody else would go on with a started conversation, told what was said before as text.
 * @param facts - the conversation.
 * @param choice - what it would run with.
 * @returns whether it is another CLI or a connection that keeps its conversations elsewhere.
 */
export function isHandover(facts: Pick<Browse, 'draft' | 'current' | 'clis'>, choice: Choice): boolean {
  if (facts.draft || facts.current === null) return false
  if (choice.cliId !== facts.current.cliId) return true
  return choice.supplierId !== facts.current.supplierId && resolvePath(facts.clis, choice).supplier?.isElsewhere === true
}

/** @returns the way to sign in, where a started conversation cannot go before somebody did. */
function missingSignIn(facts: Browse, choice: Choice): CliStep | undefined {
  const { cli, supplier } = resolvePath(facts.clis, choice)
  const isThere = facts.current?.cliId === choice.cliId && facts.current.supplierId === choice.supplierId
  if (facts.draft || isThere || cli === undefined || supplier?.trouble !== 'signed-out') return undefined
  const { id, label, icon } = cli
  return {
    cli: { id, label, ...icon === undefined ? {} : { icon } }, step: 'signIn', supplierId: supplier.id,
    ...supplier.signIn === undefined ? {} : { signIn: supplier.signIn },
  }
}

const levels: readonly Mode['level'][] = ['ask-always', 'ask-beyond-workspace', 'reviewed', 'never-ask']

function modeOf(facts: Pick<Browse, 'clis'>, choice: Choice | null): Mode | undefined {
  return resolvePath(facts.clis, choice).cli?.modes.find(({ id }) => id === choice?.modeId)
}

/**
 * Say what the user has to know before somebody else goes on.
 * @param facts - the conversation.
 * @param choice - what it goes on with.
 * @returns who that is, and what is lost or different.
 */
export function handoverNote(facts: Browse, choice: Choice): HandoverNote {
  const { cli, supplier } = resolvePath(facts.clis, choice)
  const isOtherCli = choice.cliId !== facts.current?.cliId
  const [before, after] = [modeOf(facts, facts.current), modeOf(facts, choice)]
  const isStricter = before?.level !== undefined && after?.level !== undefined && levels.indexOf(after.level) < levels.indexOf(before.level)
  return {
    name: (isOtherCli ? cli?.label : supplier?.label) ?? choice.cliId, isOfficial: !isOtherCli && supplier?.official === true,
    ...cli?.icon === undefined ? {} : { icon: cli.icon }, tasks: facts.tasks, ...isStricter ? { stricterMode: after.label } : {},
  }
}

function visibleSuppliers(cli: Cli, { current }: Browse) {
  return cli.suppliers.filter(({ id, isUnlisted }) => !isUnlisted || (current?.cliId === cli.id && current.supplierId === id))
}

function firstPath(cli: Cli, facts: Browse) {
  return facts.recall.restore(facts.host, { ...cli, suppliers: visibleSuppliers(cli, facts) })
}

/**
 * Derive the four lists, preserving provider scope even for duplicate model IDs.
 * @param cursor - local navigation.
 * @param facts - current Session and available routes.
 * @returns a snapshot of this picker.
 */
export function pickerOf(cursor: Cursor, facts: Browse): Picker {
  const { path } = cursor
  const { cli, supplier, model } = resolvePath(facts.clis, path)
  const visible = cli ? visibleSuppliers(cli, facts) : []
  const active = facts.current
  const sameCli = active?.cliId === path.cliId
  const sameSupplier = sameCli && active.supplierId === path.supplierId
  const signIn = missingSignIn(facts, path)
  /** Told with the CLI, which is what the user looks for, and not once more with its own account. */
  const isToldAbove = (entry: Cli['suppliers'][number]): boolean => !facts.draft && !sameCli && entry.official && entry.trouble === 'signed-out'
  const rows = {
    cli: roster(facts, path).map((entry) => {
      const account = facts.clis.find(({ id }) => id === entry.id)?.suppliers.find(({ official }) => official)
      const isMissing = !facts.draft && entry.id !== active?.cliId && !entry.isDisabled && account?.trouble === 'signed-out'
      return isMissing ? { ...entry, trouble: account.trouble } : entry
    }),
    supplier: visible.map(entry => ({
      ...row(entry, path.supplierId), official: entry.official,
      ...entry.id === cli?.defaultSupplierId ? { isDefault: true as const } : {},
      ...entry.trouble === undefined || isToldAbove(entry) ? {} : { trouble: entry.trouble },
    })),
    model: (supplier?.models ?? []).map(item => ({
      ...row(item, signIn ? undefined : path.modelId), ...item.contextWindow === undefined ? {} : { contextWindow: item.contextWindow },
      isDisabled: signIn !== undefined,
    })),
    strength: (model?.strengths ?? []).map(item => ({
      ...row(item, signIn ? undefined : path.strengthId), isDisabled: signIn !== undefined,
    })),
  }
  let applies: Picker['applies'] = 'draft'
  if (!facts.draft) applies = sameSupplier ? 'nextTurn' : 'otherSupplier'
  if (isHandover(facts, path)) applies = 'handover'
  if (signIn !== undefined) applies = 'signIn'
  return {
    ...cursor, path, rows, applies, ...signIn === undefined ? {} : { signIn },
    ...applies === 'handover' ? { handover: handoverNote(facts, path) } : {},
  }
}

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
    if (!next) return null
    const restored = firstPath(next, facts)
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
  const at = { column, path }
  if (column === 'model') {
    const next = beside(at, 1, facts)
    return { cursor: next.column === 'strength' ? next : null, commit: path }
  }
  // Nothing happens before the next message, so who goes on is settled with the first press. Back with the one it is with, it stays.
  const isBack = facts.staged !== null && path.cliId === facts.current?.cliId && path.supplierId === facts.current.supplierId
  return { cursor: at, ...isHandover(facts, path) || isBack ? { commit: path } : {} }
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
  return { cursor: { path, column } }
}
