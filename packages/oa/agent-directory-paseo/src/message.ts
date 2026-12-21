/** A message as the daemon takes it, text and images, and what the text it keeps says about the rest that was sent along. */
import { basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Attachment, ImageBlock, LinkBlock, PromptBlock } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from './agent.ts'
import type { QueuedItem, TimelineEntry } from './client.ts'
import { ProviderFailure } from './failure.ts'

type UserMessage = Extract<TimelineEntry['item'], { type: 'user_message' }>
type StoredImage = Pick<NonNullable<UserMessage['images']>[number], 'path' | 'fileName' | 'mimeType'>

/** What one message may bring. The daemon drops an image of another type without a word, and scales a larger one down. */
export const imageLimits = {
  mediaTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], maxCount: 20, maxBytes: 10 * 1024 * 1024,
} as const
const base64Characters = 4
const base64Bytes = 3

/** @param image An image of a message.
 * @returns Whether the daemon hands it to the agent.
 */
function isTaken({ data, mimeType }: ImageBlock): boolean {
  const bytes = data.length / base64Characters * base64Bytes
  return imageLimits.mediaTypes.some(type => type === mimeType) && data !== '' && bytes <= imageLimits.maxBytes + base64Bytes
}

/** The daemon's history keeps the text of a message and not what else was attached as text, so files and excerpts go
 * into the text itself, in a form that is read back below.
 * @param block A file, a directory or an excerpt.
 * @returns It as the agent reads it. Agents read the file after an `@`.
 */
function referenceText(block: Attachment): string {
  if (block.type === 'resource_link') {
    if (!URL.canParse(block.uri) || new URL(block.uri).protocol !== 'file:') {
      throw new ProviderFailure('invalid', 'Only files of this Host can be attached')
    }
    const path = fileURLToPath(block.uri)
    return /\s/u.test(path) ? `@"${path}"` : `@${path}`
  }
  const { uri, text } = block.resource
  return `<excerpt source=${JSON.stringify(uri)} length="${String(text.length)}">\n${text}\n</excerpt>`
}

/** A message as the daemon takes it. */
interface Outgoing {
  /** What the user typed first, so a command stays at its start. */
  readonly text: string
  readonly images: { data: string; mimeType: string }[]
  /** Text that goes after the images. The daemon keeps it out of the history. */
  readonly attachments: { type: 'text'; mimeType: 'text/plain'; text: string }[]
}

const mention = /(?<=^|\s)@(?:"[^"\n]+"|\S+)/gu

/** @param prompt Blocks of one message.
 * @param agent The agent it goes to.
 * @returns It as the daemon takes it.
 */
export function outgoing(prompt: readonly PromptBlock[], { opensMentionsInLastTextOnly }: Pick<PaseoAgent, 'opensMentionsInLastTextOnly'>): Outgoing {
  const typed: string[] = []
  const references: string[] = []
  const images: { data: string; mimeType: string }[] = []
  for (const block of prompt) {
    if (block.type === 'text') {
      typed.push(block.text)
    } else if (block.type === 'image') {
      if (!isTaken(block)) {
        throw new ProviderFailure('invalid', 'An image has a type or size the agent does not take')
      }
      images.push({ data: block.data, mimeType: block.mimeType })
    } else {
      references.push(referenceText(block))
    }
  }
  if (images.length > imageLimits.maxCount) {
    throw new ProviderFailure('invalid', 'The message has too many images')
  }
  const text = [...typed, ...references].join('\n\n')
  // The daemon puts images after the text, so the text is no longer the last block.
  const mentions = opensMentionsInLastTextOnly && images.length > 0 ? text.match(mention) ?? [] : []
  return { text, images, attachments: mentions.length === 0 ? [] : [{ type: 'text', mimeType: 'text/plain', text: mentions.join(' ') }] }
}

const linkAtEnd = /(?:^|\n\n)@(?:"(\/[^"\n]+)"|(\/\S+))$/u
const excerptStart = /(?:^|\n\n)<excerpt source=("(?:[^"\\\n]|\\.)*") length="(\d+)">\n/gu
const excerptEnd = '\n</excerpt>'

/** @param text A text that may end with an excerpt.
 * @returns The excerpt and where it starts, or undefined when the text ends otherwise.
 */
function excerptAtEnd(text: string): { attachment: Attachment; start: number } | undefined {
  if (!text.endsWith(excerptEnd)) {
    return undefined
  }
  for (const match of text.matchAll(excerptStart)) {
    const from = match.index + match[0].length
    const length = Number(match[2])
    if (from + length + excerptEnd.length === text.length) {
      const uri = JSON.parse(match[1] ?? '""') as string
      return { start: match.index, attachment: { type: 'resource', resource: { uri, text: text.slice(from, from + length) } } }
    }
  }
  return undefined
}

/** @param path A path of this Host.
 * @returns It as a link.
 */
function linkTo(path: string): LinkBlock {
  return { type: 'resource_link', uri: pathToFileURL(path).href, name: basename(path) }
}

/** @param text The text of a message as the daemon keeps it.
 * @returns What the user typed, and what `outgoing` put after it.
 */
export function received(text: string): { typed: string; references: Attachment[] } {
  const references: Attachment[] = []
  let typed = text
  for (;;) {
    const excerpt = excerptAtEnd(typed)
    const link = excerpt ? null : linkAtEnd.exec(typed)
    if (excerpt) {
      references.unshift(excerpt.attachment)
      typed = typed.slice(0, excerpt.start)
    } else if (link) {
      references.unshift(linkTo(link[1] ?? link[2] ?? ''))
      typed = typed.slice(0, link.index)
    } else {
      return { typed, references }
    }
  }
}

/** @param image An image the daemon keeps in its uploads.
 * @returns A link to it. Its content is only read when it is shown.
 */
function imageLink({ path, fileName, mimeType }: StoredImage): LinkBlock {
  return { ...linkTo(path), name: fileName, mimeType }
}

/** @param item A user's message in the history.
 * @returns Its typed text and everything that came along.
 */
export function messageOf({ text, images = [] }: Pick<UserMessage, 'text' | 'images'>): { typed: string; attachments: Attachment[] } {
  const { typed, references } = received(text)
  return { typed, attachments: [...images.map(imageLink), ...references] }
}

/** @param item A message in the queue, whose images the daemon keeps as attachments.
 * @returns Its blocks.
 */
export function queuedPrompt({ text, attachments = [] }: Pick<QueuedItem, 'text' | 'attachments'>): PromptBlock[] {
  const images = attachments.flatMap(attachment => (attachment.type === 'uploaded_file' && attachment.role === 'image' ? [attachment] : []))
  const { typed, attachments: rest } = messageOf({ text, images })
  return [...(typed === '' ? [] : [{ type: 'text' as const, text: typed }]), ...rest]
}
