/** Preview pictures of plugins, fetched once and then kept, so that they show without a network. @module */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { download } from './download.ts'
import { sha256 } from './signature.ts'

const LARGEST_PICTURE = 2 * 1024 * 1024
const PNG = [0x89, 0x50, 0x4e, 0x47]
const JPEG = [0xff, 0xd8, 0xff]

function startsWith(content: Uint8Array, start: readonly number[]): boolean {
  return start.every((byte, index) => content[index] === byte)
}

/** What a picture is by its first bytes, whatever its address or its server call it. SVG is none of them: it can hold scripts. */
function mediaTypeOf(content: Uint8Array): string | undefined {
  if (startsWith(content, PNG)) return 'image/png'
  if (startsWith(content, JPEG)) return 'image/jpeg'
  const head = Buffer.from(content.subarray(0, 12)).toString('latin1')
  return head.startsWith('RIFF') && head.endsWith('WEBP') ? 'image/webp' : undefined
}

/** The pictures kept in one folder. */
export class Previews {
  private readonly fetching = new Map<string, Promise<Uint8Array>>()

  /**
   * @param folder - where they are kept.
   * @param stallTimeoutMs - how long nothing may arrive.
   * @param lifetime - ends every download.
   */
  constructor(private readonly folder: string, private readonly stallTimeoutMs: number, private readonly lifetime: AbortSignal) {}

  /**
   * Answer a browser's request for a picture.
   * @param address - where the list says it is; undefined for a plugin without one.
   * @returns the picture, or that there is none.
   */
  async serve(address: string | undefined): Promise<Response> {
    const picture = address === undefined ? undefined : await this.read(address).catch((_error: unknown) => undefined /* Out of reach. */)
    const mediaType = picture === undefined ? undefined : mediaTypeOf(picture)
    if (picture === undefined || mediaType === undefined) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    return new Response(new Uint8Array(picture), { headers: {
      'Content-Type': mediaType, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    } })
  }

  private async read(address: string): Promise<Uint8Array> {
    const path = join(this.folder, sha256(Buffer.from(address)))
    const kept = await readFile(path).catch((_error: unknown) => undefined /* Not fetched yet. */)
    if (kept !== undefined) return kept
    const running = this.fetching.get(address)
    if (running !== undefined) return running
    const fetching = this.fetch(address, path).finally(() => { this.fetching.delete(address) })
    this.fetching.set(address, fetching)
    return fetching
  }

  private async fetch(address: string, path: string): Promise<Uint8Array> {
    const picture = await download(address, { limit: LARGEST_PICTURE, stallTimeoutMs: this.stallTimeoutMs, signal: this.lifetime })
    if (mediaTypeOf(picture) === undefined) return picture
    await mkdir(this.folder, { recursive: true, mode: 0o700 })
    await writeFileAtomic(path, picture, { mode: 0o600 })
    return picture
  }
}
