/** The images of a message against what its agent takes, and that said in DSH's terms for the composer to check first. */
import type { ImageAttachmentLimits, ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type { AgentInputs } from '@openatelier/agent-contracts/public'
import type { Translate } from '../errors.ts'

const BYTES_PER_MB = 1024 * 1024

/** What is known of an image before it is sent. */
export interface ImageFacts { readonly mediaType: string; readonly bytes: number }

/**
 * Say why an agent would not take the images of a message.
 * @param images - the images.
 * @param inputs - what the agent takes.
 * @param translate - copy of this package.
 * @returns the reason in the interface's language, or undefined when it takes them.
 */
export function refusalOf(images: readonly ImageFacts[], inputs: AgentInputs | undefined, translate: Translate): string | undefined {
  if (images.length === 0) return undefined
  if (inputs?.prompt.image !== true) return translate('images.none')
  const { images: limits } = inputs
  if (limits === undefined) return undefined
  if (images.some(image => !limits.mediaTypes.includes(image.mediaType))) return translate('images.type')
  if (images.length > limits.maxCount) return translate('images.count', { count: String(limits.maxCount) })
  if (images.some(image => image.bytes > limits.maxBytes)) {
    return translate('images.size', { size: String(Math.floor(limits.maxBytes / BYTES_PER_MB)) })
  }
  return undefined
}

/**
 * Read an agent's limits as the composer checks them while images are added.
 * @param inputs - what the agent takes.
 * @returns the limits, or undefined when it states none.
 */
export function imageLimitsOf({ images }: AgentInputs): ImageAttachmentLimits | undefined {
  if (images === undefined) return undefined
  const { mediaTypes, maxCount, maxBytes } = images
  return {
    mediaTypes: mediaTypes as readonly ImageMediaType[], maxImagesPerMessage: maxCount, maxImageBytes: maxBytes,
    // The agent limits each image alone.
    maxMessageImageBytes: maxCount * maxBytes, maxImagePixels: Number.MAX_SAFE_INTEGER, maxImageDimension: Number.MAX_SAFE_INTEGER,
  }
}

const BASE64_CHARACTERS = 4
const BASE64_BYTES = 3

/**
 * Measure an image without decoding it.
 * @param data - base64 content.
 * @returns its decoded length.
 */
export function bytesOf(data: string): number {
  return Math.floor(data.length / BASE64_CHARACTERS * BASE64_BYTES) - (/=*$/u.exec(data)?.[0].length ?? 0)
}
