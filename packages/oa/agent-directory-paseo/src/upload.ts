/** File bytes go to the daemon separately from delivery of the message. */
import type { UploadedFileBlock } from '@openatelier/agent-contracts'
import { ProviderFailure } from './failure.ts'

interface Upload {
  readonly fileName: string
  readonly mimeType: string
  readonly bytes: Uint8Array
}

interface Uploader {
  uploadFile(input: Upload): Promise<{ file: UploadedFileBlock | null; error: string | null }>
}

/** @param client Connected daemon.
 * @param input One file from the composer.
 * @returns The daemon's receipt to send and retain with the message.
 */
export async function upload(client: Uploader, input: Upload): Promise<UploadedFileBlock> {
  if (input.bytes.byteLength > 50 * 1024 * 1024) {
    throw new ProviderFailure('invalid', 'File exceeds 50 MiB')
  }
  const { file, error } = await client.uploadFile(input)
  if (error || !file || file.size !== input.bytes.byteLength) {
    throw new ProviderFailure('storage', error ?? 'Missing or incomplete upload receipt', { reason: error ?? undefined })
  }
  return file
}
