/** The file picker's place over the window: empty until something is asked for. */
import type { ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Picker } from '../model/picker.ts'
import { PickerDialog, type PickerDialogPorts } from './PickerDialog.tsx'

/** What the registration injects. */
export type FilePickerInjected = PickerDialogPorts & {
  readonly hooks: { readonly openPicker: HostObservable<Picker | undefined> }
}

type FilePickerOverlayProps = Pick<PropsRuntime<'shell.overlay'>, 'useDocumentPortal'> & PropsLocale<'oaFilePicker'> & InjectFace<FilePickerInjected>

const numbers = new WeakMap<Picker, number>()
let opened = 0

/** Another picker is another dialog, with nothing left of the one before. */
function keyOf(picker: Picker): number {
  const known = numbers.get(picker)
  if (known !== undefined) return known
  opened += 1
  numbers.set(picker, opened)
  return opened
}

/**
 * Draw the open picker.
 * @param props - the picker, and what its dialog is given.
 * @returns the dialog over everything else, a settings panel among it; nothing while no picker is open.
 */
export function FilePickerOverlay({ useDocumentPortal, useOpenPicker, ...ports }: FilePickerOverlayProps): ReactNode {
  const Portal = useDocumentPortal()
  const picker = useOpenPicker(open => open)
  if (picker === undefined) return null
  return <Portal><PickerDialog key={keyOf(picker)} picker={picker} {...ports} /></Portal>
}
