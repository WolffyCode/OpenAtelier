/** File and image preparation for composer submissions. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import type { AgentAttachment, FileUploadResult, SendMessageOptions } from '@openatelier/backend-contract'

const maxBytes = 50 * 1024 * 1024
const imageLimit = 100
const rasterTypes = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['gif', 'image/gif'],
  ['webp', 'image/webp'], ['bmp', 'image/bmp'], ['heic', 'image/heic'], ['heif', 'image/heif'],
  ['avif', 'image/avif'], ['tif', 'image/tiff'], ['tiff', 'image/tiff'],
])
const imageTypes = new Set(rasterTypes.values())

interface LocalFile {
  readonly kind: 'file' | 'image'
  readonly fileName: string
  readonly mimeType: string
  readBytes(): Promise<Uint8Array>
}

interface UploadClient {
  upload(file: { fileName: string; mimeType: string; base64: string }): Promise<FileUploadResult>
}

type Attachment = AgentAttachment | LocalFile
type AttachmentFailure = 'UNREADABLE' | 'TOO_LARGE' | 'TOO_MANY_IMAGES' | 'UNSUPPORTED_IMAGE' | 'UPLOAD_FAILED' | 'SIZE_MISMATCH'

/** A local failure identifies the file for the composer's localized report. */
class AttachmentError extends HarnessError {
  constructor(readonly fileName: string, reason: AttachmentFailure, cause?: unknown) {
    super(`${fileName}: ${reason}`, `ATTACHMENT_${reason}`, { cause })
  }
}

/**
 * @param mimeType - The supplied type takes precedence over a potentially misleading extension.
 * @param path - The original name or path when the file has no type.
 * @returns A raster MIME type, or null for a regular file.
 */
export function imageType(mimeType: string, path: string): string | null {
  if (mimeType.trim()) {
    const type = mimeType.split(';')[0]?.trim().toLowerCase()
    if (type === 'image/jpg') return 'image/jpeg'
    return type && imageTypes.has(type) ? type : null
  }
  const extension = /\.([^.\/]+)$/u.exec(path.split(/[?#]/u)[0] ?? '')?.[1]
  return extension ? rasterTypes.get(extension.toLowerCase()) ?? null : null
}

/**
 * @param fileName - The item to identify if it cannot be sent.
 * @param size - Size before Base64 encoding.
 * @throws When a single file exceeds the upload limit.
 */
export function checkFileSize(fileName: string, size: number): void {
  if (size > maxBytes) throw new AttachmentError(fileName, 'TOO_LARGE')
}

/**
 * Prepare local originals sequentially. Resizing belongs to the service that knows the provider's limits.
 * @param items - Local files and ready attachments, including those restored from a queue.
 * @param chat - Upload method on the destination host.
 * @param imageMode - Send image data inline or reference uploaded images by their returned file id.
 * @returns The fields shared by an ordinary message, a provider switch and a first prompt.
 * @throws A failed read or upload stops the whole submission and preserves the file name.
 */
export async function prepareAttachments(
  items: readonly Attachment[], chat: UploadClient, imageMode: 'inline' | 'upload',
): Promise<Pick<SendMessageOptions, 'images' | 'attachments'>> {
  let count = 0
  for (const item of items) {
    if ('kind' in item) {
      if (item.kind !== 'image') continue
    } else if (item.type !== 'uploaded_file' || item.role !== 'image') continue
    count += 1
    if (count > imageLimit) throw new AttachmentError(item.fileName, 'TOO_MANY_IMAGES')
  }

  const images: NonNullable<SendMessageOptions['images']> = []
  const attachments: AgentAttachment[] = []
  const uploadedImages: AgentAttachment[] = []
  for (const item of items) {
    if (!('kind' in item)) {
      attachments.push(item)
      continue
    }
    const { fileName, kind } = item
    const mimeType = kind === 'image' ? imageType(item.mimeType, fileName) : item.mimeType
    if (mimeType === null) throw new AttachmentError(fileName, 'UNSUPPORTED_IMAGE')
    let bytes: Uint8Array
    try {
      bytes = await item.readBytes()
    } catch (error) {
      throw new AttachmentError(fileName, 'UNREADABLE', error)
    }
    checkFileSize(fileName, bytes.byteLength)
    const base64 = bytesToBase64(bytes)
    if (kind === 'image' && imageMode === 'inline') {
      images.push({ data: base64, mimeType })
      continue
    }
    let result: FileUploadResult
    try {
      result = await chat.upload({ fileName, mimeType, base64 })
    } catch (error) {
      throw new AttachmentError(fileName, 'UPLOAD_FAILED', error)
    }
    const { error, file } = result
    if (error || !file) throw new AttachmentError(fileName, 'UPLOAD_FAILED', error)
    if (file.size !== bytes.byteLength) throw new AttachmentError(fileName, 'SIZE_MISMATCH')
    if (kind === 'image') uploadedImages.push({ ...file, role: 'image' })
    else attachments.push(file)
  }
  attachments.push(...uploadedImages)
  if (images.length) return { images, attachments }
  return { attachments }
}
