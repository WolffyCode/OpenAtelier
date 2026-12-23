/**
 * `ctx.filePicker` over the one dialog: which picker is open, and its answer to whoever asked.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostId } from '@openatelier/hosts/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { FilePickerService, PickOptions, PickResult } from '../contract.ts'
import { Picker, type PickerPorts } from './model/picker.ts'

/** What every picker is made with, once the host is known. */
export type SharedPorts = Omit<PickerPorts, 'finish'>

/** Opens pickers, one at a time. */
export class FilePicking implements FilePickerService {
  /** The picker the dialog draws. */
  readonly open = new ValueSource<Picker | undefined>(undefined)
  private close: (() => void) | undefined

  /** @param ports - what pickers are made with. */
  constructor(private readonly ports: SharedPorts) {}

  /** @inheritdoc */
  async pick(options: PickOptions, signal?: AbortSignal): Promise<PickResult | undefined> {
    this.expectHost(options.hostId)
    if (signal?.aborted === true) return undefined
    this.close?.()
    return new Promise((resolve) => {
      const finish = (result: PickResult | undefined): void => {
        signal?.removeEventListener('abort', cancel)
        picker.dispose()
        if (this.open.getSnapshot() === picker) this.open.set(undefined)
        resolve(result)
      }
      const cancel = (): void => { finish(undefined) }
      const picker = new Picker(options, { ...this.ports, finish })
      this.close = cancel
      signal?.addEventListener('abort', cancel, { once: true })
      this.open.set(picker)
    })
  }

  /** Close the picker that is open; its answer is that nothing was picked. */
  dispose(): void {
    this.close?.()
  }

  private expectHost(hostId: HostId | undefined): void {
    if (hostId === undefined || hostId === this.ports.hostId) return
    throw new HarnessError(`file picker: the files of host "${hostId}" cannot be shown`, 'FILE_PICKER_UNKNOWN_HOST')
  }
}
