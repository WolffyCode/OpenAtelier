/** Images of a conversation, read from this Host's files for its owner. */
import { constants, type FileHandle, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ConversationFrame, ImageBlock, PromptBlock, Row } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { failure } from './failures.ts'

/** Shown inline in the browser. A larger file is opened as a file instead. */
const maxBytes = 20 * 1024 * 1024
const signatureBytes = 12

/** @param head The first bytes of a file.
 * @returns The type of image it is, or undefined for anything else.
 */
function imageTypeOf(head: Buffer): string | undefined {
  const text = head.toString('latin1')
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (text.startsWith('GIF87a') || text.startsWith('GIF89a')) return 'image/gif'
  if (text.startsWith('RIFF') && text.slice(8, signatureBytes) === 'WEBP') return 'image/webp'
  return undefined
}

async function read(file: FileHandle, signal: AbortSignal): Promise<ImageBlock> {
  const stats = await file.stat()
  if (!stats.isFile() || stats.size > maxBytes) throw failure('not-found')
  const head = Buffer.alloc(signatureBytes)
  await file.read(head, 0, signatureBytes, 0)
  const mimeType = imageTypeOf(head)
  // An agent chooses the addresses in its replies, so only what is an image by its content is handed out.
  if (mimeType === undefined) throw failure('not-found')
  const chunks: Buffer[] = []
  // The file may grow while it is read.
  for await (const chunk of file.createReadStream({ start: 0, end: maxBytes, autoClose: false, signal })) chunks.push(chunk as Buffer)
  const content = Buffer.concat(chunks)
  if (content.length > maxBytes) throw failure('not-found')
  return { type: 'image', data: content.toString('base64'), mimeType }
}

/**
 * @param uri `file:` address of an image.
 * @param signal Caller cancellation.
 * @returns The image.
 * @throws `not-found` for anything that is no readable image.
 */
export async function readImage(uri: string, signal: AbortSignal): Promise<ImageBlock> {
  if (!URL.canParse(uri) || new URL(uri).protocol !== 'file:' || new URL(uri).host !== '') throw failure('not-found')
  let file: FileHandle
  try {
    // Opening a pipe would otherwise wait for its other end.
    file = await open(await realpath(fileURLToPath(uri)), constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    throw failure('not-found', error)
  }
  try {
    return await read(file, signal)
  } finally { await file.close() }
}

const markdownImage = /!\[[^\]]*\]\((file:\/\/(?:\\.|[^)\\])+)\)/gu

function imagesOfRow({ item }: Row): string[] {
  if (item.kind !== 'update') return []
  const { update } = item
  if (update.sessionUpdate === 'user_message_chunk') return imagesOfPrompt([update.content, ...update.attachments ?? []])
  if (update.sessionUpdate === 'agent_message_chunk') {
    if (update.content.type === 'resource_link') return [update.content.uri]
    return [...update.content.text.matchAll(markdownImage)].map(match => (match[1] ?? '').replaceAll(/\\(.)/gu, '$1'))
  }
  return 'output' in update && typeof update.output === 'object' ? update.output.links.map(({ uri }) => uri) : []
}

function imagesOfPrompt(prompt: readonly PromptBlock[]): string[] {
  return prompt.flatMap(block => (block.type === 'resource_link' && block.mimeType?.startsWith('image/') ? [block.uri] : []))
}

/**
 * The images each conversation showed its readers. An address in a reply is the agent's own choice, and a reader may ask
 * for any, so only those are read. Only the addresses are kept, until the Host ends, and noted again when the conversation
 * is opened.
 */
export class ShownImages {
  private readonly shown = new Map<OaSessionId, Set<string>>()

  rows(id: OaSessionId, rows: readonly Row[]): void {
    this.add(id, rows.flatMap(imagesOfRow))
  }

  frame(id: OaSessionId, frame: ConversationFrame): void {
    if (frame.kind === 'upsert') this.rows(id, [frame.row])
    if (frame.kind === 'baseline') this.rows(id, frame.page.rows)
    const state = frame.kind === 'baseline' ? frame.page.state : undefined
    const { queue = [] } = frame.kind === 'state' ? frame.state : state ?? {}
    this.add(id, queue.flatMap(({ prompt }) => imagesOfPrompt(prompt)))
  }

  has(id: OaSessionId, uri: string): boolean { return this.shown.get(id)?.has(uri) === true }

  private add(id: OaSessionId, uris: readonly string[]): void {
    if (uris.length === 0) return
    const known = this.shown.get(id) ?? new Set()
    for (const uri of uris) known.add(uri)
    this.shown.set(id, known)
  }
}

/**
 * Read a bounded attachment or source excerpt from the Session's project.
 * @param cwd - directory from the live host binding.
 * @param name - absolute or project-relative path.
 * @param part - image, report, or one-based line number.
 * @param signal - lifetime of the requesting view.
 * @returns a raster data URL or plain text.
 */
export async function projectContent(cwd: string, name: string, part: 'image' | 'report' | number, signal: AbortSignal): Promise<string> {
  if (!name || !isAbsolute(cwd) || typeof part === 'number' && (!Number.isSafeInteger(part) || part < 1)) throw failure('invalid')
  const root = await realpath(cwd)
  const path = await realpath(resolve(root, name))
  const local = relative(root, path)
  if (!local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local)) throw failure('not-found')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (await realpath(path) !== path) throw failure('not-found')
    if (part === 'image') {
      const image = await read(file, signal)
      return `data:${image.mimeType};base64,${image.data}`
    }
    const stats = await file.stat()
    if (!stats.isFile() || stats.size > 1_000_000) throw failure('not-found')
    const buffers: Buffer[] = []
    for await (const chunk of file.createReadStream({ signal, end: 1_000_000, autoClose: false })) buffers.push(chunk as Buffer)
    const bytes = Buffer.concat(buffers)
    if (bytes.length > 1_000_000 || bytes.includes(0)) throw failure('not-found')
    const body = bytes.toString('utf8')
    if (part === 'report') return body
    return body.split(/\r?\n/u).slice(Math.max(0, part - 3), part + 2).map(line => line.slice(0, 600)).join('\n')
  } finally { await file.close() }
}
