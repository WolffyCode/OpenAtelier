/**
 * The file picker's public contract: the service `ctx.filePicker` and what it is asked and answers. Types and constants
 * only, so any package can `import type` it.
 * @module @openatelier/file-picker/client/contract
 */
import type { HostId } from '@openatelier/hosts/client/contract'

/** The service name of {@link FilePickerService}. */
export const FILE_PICKER_SERVICE = 'filePicker'

/** What is picked: one folder, one file, or any number of files. */
export type PickMode = 'directory' | 'file' | 'files'

/** A choice of file types. */
export interface PickFilter {
  /** Localized, as "Images". */
  readonly label: string
  /** Extensions, with or without the leading dot; case does not matter. */
  readonly extensions: readonly string[]
}

/** An item that is listed but cannot be picked. */
export interface PickDisabled {
  readonly path: string
  /** Localized, a short word put behind its name. */
  readonly reason: string
}

/** What a caller asks for. */
export interface PickOptions {
  readonly mode: PickMode
  /** Localized title of the dialog. */
  readonly title: string
  /** A localized line beside the title. */
  readonly subtitle?: string
  /** What the confirming button says, as "Add project". */
  readonly confirmLabel: string
  /** The host whose files are shown; the window's own without it, and the only one there is for now. */
  readonly hostId?: HostId
  /** The absolute path of the folder to begin in, unless {@link rememberKey} knows a later one. */
  readonly startPath?: string
  /** Callers with the same key begin where the last of them confirmed. */
  readonly rememberKey?: string
  /** Offered for files; the first is chosen at first, and "All files" is always there. */
  readonly filters?: readonly PickFilter[]
  readonly disabled?: readonly PickDisabled[]
}

/** A file that was picked, not read yet. Both calls reject when it is gone or may not be read. */
export interface PickedFile {
  /** Its absolute path, as in {@link PickResult.paths}. */
  readonly path: string
  /** @returns how many bytes it has now. */
  size(): Promise<number>
  /** @returns its content, without a media type. */
  read(): Promise<Blob>
}

/** What was picked: at least one path. */
export interface PickResult {
  readonly hostId: HostId
  /** Absolute paths. */
  readonly paths: readonly string[]
  /** The items of {@link paths} to read, in the same order; empty when a folder was asked for. */
  readonly files: readonly PickedFile[]
}

/** `ctx.filePicker`: the one dialog for choosing files and folders. */
export interface FilePickerService {
  /**
   * Ask the user for files or a folder of the computer the application runs on.
   * @param options - what is asked for.
   * @param signal - withdraws the question, which then answers undefined.
   * @returns what was picked; undefined when the user cancelled, or another call replaced this one.
   */
  pick(options: PickOptions, signal?: AbortSignal): Promise<PickResult | undefined>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The dialog for choosing files and folders, provided by `@openatelier/file-picker`. */
    filePicker: FilePickerService
  }
}
