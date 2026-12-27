/** What the user sent beside the typed text, as the blocks of DSH's user message and back. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AttachmentId, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import { base64ToBytes } from '@deepseek-ai/dsh-util-crypto'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type { LinkBlock, NativeAttachment, PromptBlock } from '@openatelier/agent-contracts/public'

const IMAGE = 'image/'

/**
 * Copy a value as the wire carries it.
 * @param value - any value made of data.
 * @returns the same without the fields that are undefined.
 */
export function jsonOf(value: object): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

/**
 * Tell whether a block stands for an image of the conversation.
 * @param block - a block of a message.
 * @returns whether it is a link to an image.
 */
export function isImageLink(block: PromptBlock): block is LinkBlock & { readonly mimeType: string } {
  return block.type === 'resource_link' && block.mimeType?.startsWith(IMAGE) === true
}

/**
 * Read an address as a path.
 * @param uri - an address.
 * @returns the Host path of a `file:` address, or the address as it is.
 */
export function pathOf(uri: string): string {
  if (!URL.canParse(uri)) return uri
  const { protocol, pathname } = new URL(uri)
  // A Windows path follows the slash of its address.
  return protocol === 'file:' ? decodeURIComponent(pathname).replace(/^\/(?=[A-Za-z]:)/u, '') : uri
}

/** The text a block reads as: a file as the mention the composer writes, an excerpt as a quote below its source. */
function textOf(block: PromptBlock): string {
  switch (block.type) {
    case 'text': return block.text
    case 'resource_link': {
      const path = pathOf(block.uri)
      return /\s/u.test(path) ? `@"${path}"` : `@${path}`
    }
    case 'resource': return [pathOf(block.resource.uri), ...block.resource.text.split('\n')].map(line => `> ${line}`).join('\n')
    case 'forge_issue':
    case 'forge_change_request': return block.url
    case 'uploaded_file':
    case 'image': return ''
    default: return assertNever(block, 'prompt block')
  }
}

/** An image kept by the directory, named by its address. Its size is not told. */
function imageOf({ uri, name, mimeType }: LinkBlock & { readonly mimeType: string }): ImageAttachmentRef {
  return { attachmentId: brandString<AttachmentId>(uri), mediaType: mimeType as ImageMediaType, bytes: 0, width: 0, height: 0, name }
}

/**
 * Read what was sent as DSH draws a user's message.
 * @param prompt - its blocks: the typed text first.
 * @returns the images, then one text with everything else.
 */
export function messageContent(prompt: readonly PromptBlock[]): readonly ContentBlock[] {
  const images = prompt.filter(isImageLink)
  const typed = prompt.flatMap(block => block.type === 'text' ? [block.text] : [])
  const text = prompt.filter(block => !isImageLink(block)
    && !((block.type === 'forge_issue' || block.type === 'forge_change_request') && typed.some(value => value.includes(block.url))))
    .map(textOf).filter(part => part !== '').join('\n\n')
  return [
    ...prompt.flatMap((block): ContentBlock[] => block.type === 'uploaded_file' ? [{
      type: 'file', attachment: { attachmentId: brandString<AttachmentId>(block.id), name: block.fileName, bytes: block.size },
    }] : []),
    ...images.map((image): ContentBlock => ({ type: 'image', attachment: imageOf(image) })), ...text === '' ? [] : [{ type: 'text' as const, text }],
  ]
}

/** A message as the composer holds it. */
export interface MessageDraft {
  readonly text: string
  readonly images: readonly File[]
  readonly files?: readonly NativeAttachment[]
}

/**
 * Read a message as a draft, to have it changed.
 * @param prompt - its blocks, the images with their content.
 * @returns the text with everything that is not an image, and the images.
 */
export function draftOf(prompt: readonly PromptBlock[]): MessageDraft {
  const files = prompt.filter((block): block is NativeAttachment => (
    block.type === 'uploaded_file' || block.type === 'forge_issue' || block.type === 'forge_change_request'
  ))
  return {
    text: prompt.filter(block => block.type !== 'forge_issue' && block.type !== 'forge_change_request')
      .map(textOf).filter(part => part !== '').join('\n\n'),
    ...files.length > 0 ? { files } : {},
    images: prompt.flatMap(block => block.type === 'image' ? [new File([base64ToBytes(block.data)], '', { type: block.mimeType })] : []),
  }
}
