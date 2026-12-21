import type {
  CreatedEntry, CreateRequest, FolderItem, MarkedPlace, PictureRequest, RestoreResult, TransferFrame, TransferRequest, TrashReceipt,
  TrashResult, TreePlace, WrittenFile,
} from '../../src/types.ts'

/** The Host half's changes, which throw what goes wrong. */
export interface HostChanges {
  create(request: CreateRequest): Promise<CreatedEntry>
  contents(place: TreePlace): Promise<readonly FolderItem[]>
  writePicture(request: PictureRequest): Promise<WrittenFile>
  transfer(request: TransferRequest, signal: AbortSignal): AsyncGenerator<TransferFrame>
  trash(places: readonly MarkedPlace[]): Promise<readonly TrashResult[]>
  restore(receipts: readonly TrashReceipt[]): Promise<readonly RestoreResult[]>
}

/** Make them. @param trash - the folder that stands for the trash. */
export function hostChanges(trash: string): HostChanges
