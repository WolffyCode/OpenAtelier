/** Images of a conversation, read from this Host's files for its owner. */
import { constants, type FileHandle, open, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { ConversationFrame, ImageBlock, PromptBlock, Row, SessionState } from '@openatelier/agent-contracts/public'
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
    if (frame.kind === 'state') this.state(id, frame.state)
    if (frame.kind === 'baseline') {
      this.rows(id, frame.page.rows)
      this.state(id, frame.page.state)
    }
  }

  private state(id: OaSessionId, { queue = [] }: SessionState): void {
    this.add(id, queue.flatMap(({ prompt }) => imagesOfPrompt(prompt)))
  }

  has(id: OaSessionId, uri: string): boolean { return this.shown.get(id)?.has(uri) === true }

  /** An image that waited in the queue can be sent again by its address, since a reader never got its content.
   * @param id Session the message goes to.
   * @param prompt Blocks of the message.
   * @param signal Caller cancellation.
   * @returns The blocks with the content of such images.
   */
  async resolve(id: OaSessionId, prompt: readonly PromptBlock[], signal: AbortSignal): Promise<readonly PromptBlock[]> {
    return Promise.all(prompt.map(async (block) => {
      if (imagesOfPrompt([block]).length === 0 || block.type !== 'resource_link') return block
      if (!this.has(id, block.uri)) throw failure('invalid')
      return readImage(block.uri, signal)
    }))
  }

  private add(id: OaSessionId, uris: readonly string[]): void {
    if (uris.length === 0) return
    const known = this.shown.get(id) ?? new Set()
    for (const uri of uris) known.add(uri)
    this.shown.set(id, known)
  }
}
