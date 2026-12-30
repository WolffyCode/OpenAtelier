/** What a page may read of this Mac: the files of its conversation, and pictures. Never a place with credentials. */
import { constants, open, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { BackendError, draftImage, transfer, type FileReadResult, type TabRecord } from '@openatelier/contracts-backend'

/** Absolute paths. One that does not exist protects and offers nothing. */
export interface Places {
  dataRoot: string
  /** The configuration of every CLI that this instance or the user starts. */
  directories: readonly string[]
  /** Files with credentials, wherever the user keeps them. */
  files: readonly string[]
  /** Where Codex stores its drawings, inside its configuration. */
  pictures: readonly string[]
}

const refusal = () => new BackendError('oa:error.forbidden', '只能读这段对话的目录里的文件、上传过的附件和图片')

/** By identity, because one place can have several spellings. */
async function identify(path: string) {
  const { dev, ino } = await stat(path, { bigint: true })
  return `${dev}:${ino}`
}

/** @returns The places by identity. One that does not exist has nothing to protect or to offer. */
async function identities(paths: readonly string[]) {
  const found = await Promise.all(paths.map(async path => [await identify(path).catch(() => ''), path] as const))
  return new Map(found.filter(([identity]) => identity))
}

/** @returns The identities of all folders around this file, the nearest first. */
async function parentsOf(file: string) {
  const parents: string[] = []
  for (let current = dirname(file); ; current = dirname(current)) {
    parents.push(await identify(current))
    if (current === dirname(current)) return parents
  }
}

const signatures = [
  /^\x89PNG\r\n\x1a\n/, /^\xff\xd8\xff/, /^GIF8[79]a/, /^RIFF[^]{4}WEBP/, /^(?:II\*\0|MM\0\*)/,
  // Text can begin like a bitmap, but has no zero bytes.
  /^BM[^]{4}\0{4}/,
  // Films have the same container.
  /^[^]{4}ftyp(?:avi[fs]|hei[cfmsx]|hev[cx]|mif1|msf1)/,
]

function isPicture(bytes: Uint8Array) {
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1')
  return signatures.some(signature => signature.test(head))
}

/**
 * @param cwd - The folder of the conversation, as Paseo reports it.
 * @param path - Absolute, or relative to that folder.
 * @param read - Reads a file inside a folder and refuses one that a link leads out of it.
 */
export async function readAllowed(
  cwd: string, path: string, { dataRoot, directories, files, pictures }: Places,
  read: (folder: string, file: string) => Promise<FileReadResult>,
) {
  const paseo = join(dataRoot, 'paseo')
  const attachments = ['uploads', 'paseo-attachments'].map(name => join(paseo, name))
  const work = ['workspaces', 'worktrees'].map(name => join(paseo, name))

  const file = await realpath(resolve(cwd, path)).catch(() => { throw new BackendError('oa:error.not-found', '没有这个文件') })
  const [itself, parents, secrets, closed, open, offered] = await Promise.all([
    identify(file), parentsOf(file), identities(files), identities([dataRoot, ...directories]),
    identities([...attachments, ...work, ...pictures]), identities([cwd, ...attachments, ...pictures]),
  ])
  if (secrets.has(itself)) throw refusal()
  // Folders for the work of conversations lie inside protected ones and the other way round. The nearest decides.
  const nearest = parents.find(folder => closed.has(folder) || open.has(folder))
  if (nearest !== undefined && closed.has(nearest)) throw refusal()

  const folder = parents.find(parent => offered.has(parent))
  if (folder !== undefined) return read(await realpath(offered.get(folder)!), file)
  // Agents keep screenshots elsewhere, such as in /tmp. What arrived decides, because the path can change meanwhile.
  const found = await read(dirname(file), file)
  if (!isPicture(found.bytes)) throw refusal()
  return found
}

const missingImage = () => new BackendError('oa:error.not-found', '图片不在了')
const refusedImage = () => new BackendError('oa:error.forbidden', '只能读这份草稿自己的图片')

/** macOS refuses to open a path with a link anywhere in it. Node has no name for this flag. */
const noLinks = 0x20000000
/** A pipe would otherwise wait for a writer. */
const readOnly = constants.O_RDONLY | constants.O_NONBLOCK | noLinks

/**
 * Reads an uploaded image that a chat tab keeps. The page names the tab and the attachment, never a path.
 *
 * @param state - The saved state of that tab. A page wrote it, so its path is not trusted.
 * @param attachmentId - The attachment to look for in it.
 * @param dataRoot - Holds the uploads.
 */
export async function readDraftImage(state: TabRecord['state'], attachmentId: string, dataRoot: string): Promise<FileReadResult> {
  const image = draftImage(state, attachmentId)
  if (!image) throw refusedImage()
  try {
    const uploads = await realpath(join(dataRoot, 'paseo/uploads'))
    const file = await realpath(image.path)
    if (!file.startsWith(uploads + sep)) throw refusedImage()
    // A folder exchanged for a link since then makes this fail.
    const handle = await open(file, readOnly)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.size > transfer.maxBytes) throw refusedImage()
      const bytes = new Uint8Array(await handle.readFile())
      if (!isPicture(bytes)) throw refusedImage()
      return { bytes, mime: image.mimeType, size: bytes.length, path: file, modifiedAt: opened.mtime.toISOString(), kind: 'image' }
    } finally {
      await handle.close()
    }
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') throw missingImage()
    if (code === 'ELOOP') throw refusedImage()
    throw error
  }
}
