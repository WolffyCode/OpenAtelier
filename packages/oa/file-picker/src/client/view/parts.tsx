/**
 * What every way of showing a folder draws of an item: its icon, its name, the caller's word on it, and the field a name is
 * written in.
 * @module
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { PickerEntry } from '../model/entries.ts'
import { stemLengthOf, type NameHit } from '../model/names.ts'
import type { Naming, Picker, PickerState } from '../model/picker.ts'
import type { PickerRow } from '../model/rows.ts'
import type { PressGesture } from '../model/selection.ts'
import type { PickerTranslate } from './words.ts'
import css from './picker.module.css'

/** What every part of the dialog is given. */
export interface PartProps {
  readonly picker: Picker
  readonly state: PickerState
  readonly t: PickerTranslate
}

/** Opens the menu of items, or of the folder, at a place of the window. */
export type OpenMenu = (paths: readonly string[] | undefined, at: { readonly x: number; readonly y: number }) => void

/** What the ways of showing a folder are given besides. */
export interface FolderViewProps extends PartProps {
  readonly openMenu: OpenMenu
}

/**
 * An item's icon, from the icon theme the file trees have too.
 * @param props - the item, whether it is closed to the application, and the size in pixels.
 * @returns the icon, with a lock or an arrow on it where there is something to say.
 */
export function EntryIcon({ entry, isClosed = false, size }: {
  readonly entry: Pick<PickerEntry, 'name' | 'path' | 'kind' | 'isLink'>
  readonly isClosed?: boolean
  readonly size: number
}): ReactNode {
  const badge = entry.kind === 'broken' ? 'lucide/triangle-alert' : undefined
  return (
    <span className={css.icon} style={{ width: size, height: size }}>
      <FileTypeIcon {...entry.kind === 'folder' ? { folder: entry.path } : { path: entry.path }} size={size} />
      {isClosed && <Badge name="lucide/lock" />}
      {!isClosed && badge !== undefined && <Badge name={badge} />}
      {!isClosed && badge === undefined && entry.isLink && <Badge name="general/up" />}
    </span>
  )
}

const BADGE_PX = 9

function Badge({ name }: { readonly name: 'lucide/lock' | 'lucide/triangle-alert' | 'general/up' }): ReactNode {
  return <i className={css.badge} data-badge={name}><Icon name={name} size={BADGE_PX} /></i>
}

/**
 * A name with what was searched for marked.
 * @param props - the name, and what of it was found.
 * @returns the name.
 */
export function EntryName({ name, hit }: { readonly name: string; readonly hit?: NameHit | undefined }): ReactNode {
  if (hit === undefined) return <span className={css.nameText}>{name}</span>
  // The places are those of the composed name.
  const composed = name.normalize('NFC')
  return (
    <span className={css.nameText}>
      {composed.slice(0, hit.start)}<mark>{composed.slice(hit.start, hit.end)}</mark>{composed.slice(hit.end)}
    </span>
  )
}

function gestureOf({ metaKey, ctrlKey, shiftKey }: MouseEvent): PressGesture {
  if (metaKey || ctrlKey) return 'toggle'
  return shiftKey ? 'range' : 'only'
}

/**
 * What an item answers to the pointer, the same in the list and among the icons.
 * @param row - the item.
 * @param props - the picker, and what opens a menu.
 * @returns the attributes and handlers of its element.
 */
export function rowProps(row: PickerRow, { picker, state, openMenu }: Omit<FolderViewProps, 't'>) {
  const { entry, refusal } = row
  const isSelected = state.selection.paths.has(entry.path)
  return {
    'role': 'option',
    'aria-label': entry.name,
    'aria-selected': isSelected,
    'aria-disabled': refusal !== undefined,
    'data-oa-picker-item': entry.path,
    'data-hidden-file': entry.isHidden || undefined,
    'data-cut': (state.held?.mode === 'cut' && state.held.paths.includes(entry.path)) || undefined,
    'onClick': (event: MouseEvent) => { picker.press(row, gestureOf(event)) },
    'onDoubleClick': () => { picker.open(row) },
    'onContextMenu': (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      // A menu is for what is selected when it opens on it, and else for the item alone.
      if (!isSelected && refusal === undefined) picker.press(row, 'only')
      openMenu(isSelected ? [...state.selection.paths] : [entry.path], { x: event.clientX, y: event.clientY })
    },
  } as const
}

/**
 * The item being made, as an icon can be drawn of it.
 * @param naming - what is being named.
 * @returns the item; undefined for one that is there already.
 */
export function draftOf(naming: Naming | undefined): PickerEntry | undefined {
  if (naming?.type !== 'new') return undefined
  return { name: naming.name, path: naming.name, kind: naming.isFolder ? 'folder' : 'file', isLink: false, isHidden: false }
}

/**
 * The field a name is written in, where the name stands. Return and a press elsewhere take the name, Escape leaves it.
 * @param props - the picker, what is named, and the dictionary.
 * @returns the field, with the name before its extension selected.
 */
export function NameField({ picker, naming, t }: Pick<PartProps, 'picker' | 't'> & { readonly naming: Naming }): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.setSelectionRange(0, stemLengthOf(naming.name, naming.isFolder))
  }, [naming])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    const isDone = event.key === 'Enter' || event.key === 'Escape'
    // Everything typed is the name's; ⌘ keys go on to the dialog, which leaves the field its own.
    if (!event.metaKey && !event.ctrlKey) event.stopPropagation()
    if (!isDone) return
    event.preventDefault()
    const content = event.currentTarget.closest<HTMLElement>('[data-oa-picker-content]')
    if (event.key === 'Enter') void picker.finishNaming(event.currentTarget.value)
    else picker.cancelNaming()
    content?.focus({ preventScroll: true })
  }
  const stop = (event: MouseEvent): void => { event.stopPropagation() }
  return (
    <input ref={input} className={css.nameField} defaultValue={naming.name} aria-label={t('name.label')} spellCheck={false} autoComplete="off"
      onKeyDown={onKeyDown} onBlur={(event) => { void picker.finishNaming(event.currentTarget.value) }}
      onClick={stop} onDoubleClick={stop} onContextMenu={stop} />
  )
}

/**
 * The name of an item, or the field while it is given another.
 * @param props - the item, and what the dialog's parts are given.
 * @returns the name.
 */
export function NameOf({ row, picker, state, t }: PartProps & { readonly row: PickerRow }): ReactNode {
  const { naming } = state
  if (naming?.type === 'rename' && naming.path === row.entry.path) return <NameField picker={picker} naming={naming} t={t} />
  return <EntryName name={row.entry.name} hit={row.hit} />
}

/** @param props - why the caller does not take the item. @returns the words behind its name. */
export function Reason({ reason }: { readonly reason: string | undefined }): ReactNode {
  return reason === undefined ? null : <span className={css.reason}>{reason}</span>
}
