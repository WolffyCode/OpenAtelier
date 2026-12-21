/**
 * What a request must look like before anything is done for it. TypeScript says it to the application's own code; whoever
 * else reaches an endpoint is refused here.
 * @module
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { CreateRequest, MarkedPlace, OnTaken, PictureRequest, TransferRequest, TrashReceipt, TreePlace } from '../types.ts'
import { PICTURE_AT_MOST_BYTES } from '../picture-size.ts'

const place = z.strictObject({ root: z.string(), path: z.string() })
const markedPlace: z.ZodType<MarkedPlace> = place.extend({ expected: z.string().exactOptional() })
const onTaken: z.ZodType<OnTaken> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('fail') }),
  z.strictObject({ type: z.literal('keep-both'), word: z.string().exactOptional() }),
  z.strictObject({ type: z.literal('replace') }),
])

/** The form of a request to make something. */
export const createRequest: z.ZodType<CreateRequest> = z.strictObject({ folder: place, path: z.string(), isFolder: z.boolean() })
/** The form of a request to move or copy something. */
export const transferRequest: z.ZodType<TransferRequest> = z.strictObject({
  mode: z.enum(['move', 'copy']), source: markedPlace, folder: place, name: z.string(), onTaken,
})
/** The form of a request about one folder. */
export const placeRequest: z.ZodType<TreePlace> = place
/** The form of a directory's absolute path. */
export const directoryRequest: z.ZodType<string> = z.string().refine(path => isAbsolute(path) && !path.includes('\0'))
/** The form of a request to offer things to other programs. */
export const offerRequest: z.ZodType<readonly TreePlace[]> = z.array(place)
/** The form of a request to write a picture. */
export const pictureRequest: z.ZodType<PictureRequest> = z.strictObject({
  folder: place, name: z.string(), data: z.string().max(Math.ceil(PICTURE_AT_MOST_BYTES / 3) * 4),
})
/** The form of a request to throw things away. */
export const trashRequest: z.ZodType<readonly MarkedPlace[]> = z.array(markedPlace)
/** The form of a request to put things back. */
export const restoreRequest: z.ZodType<readonly TrashReceipt[]> = z.array(z.string())

/**
 * Take a request only in its form.
 * @param form - what it must look like.
 * @param request - what came.
 * @returns the request.
 * @throws `gateway/bad-request` for anything else.
 */
export function requestIn<Request>(form: z.ZodType<Request>, request: unknown): Request {
  const read = form.safeParse(request)
  if (!read.success) throw new RemoteError('gateway/bad-request', `file changes: ${z.prettifyError(read.error)}`, {})
  return read.data
}
