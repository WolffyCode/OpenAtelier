/** The pictures sources give their things, kept on disk and handed to windows as data, so no window asks a stranger. @module */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { download } from '@openatelier/plugin-market/host/download'
import type { ListedItem } from './listing.ts'

const LARGEST = 512 * 1024
const HEAD = 256
/** What the first bytes of each kind of picture are. A browser runs no script of a picture it only shows. */
const TYPES: readonly (readonly [RegExp, string])[] = [
  [/^\x89PNG/u, 'image/png'], [/^\xFF\xD8\xFF/u, 'image/jpeg'], [/^RIFF.{4}WEBP/su, 'image/webp'], [/^GIF8/u, 'image/gif'],
  [/^(?:\xEF\xBB\xBF)?\s*(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg/isu, 'image/svg+xml'],
]

function typeOf(picture: Uint8Array): string | undefined {
  const head = Buffer.from(picture.subarray(0, HEAD)).toString('latin1')
  return TYPES.find(([pattern]) => pattern.test(head))?.[1]
}

/** Owns one private directory of pictures. */
export class Pictures {
  /**
   * @param root - the directory, which need not exist.
   * @param stallTimeoutMs - how long nothing may arrive before a picture is given up.
   */
  constructor(private readonly root: string, private readonly stallTimeoutMs: number) {}

  private pathOf(name: string): string {
    return join(this.root, createHash('sha256').update(name).digest('hex'))
  }

  /**
   * Keep a picture; one that is too large or none is left out.
   * @param name - names it: the id of a file, or an address.
   * @param picture - its bytes.
   */
  async keep(name: string, picture: Uint8Array): Promise<void> {
    if (picture.length > LARGEST || typeOf(picture) === undefined) return
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await writeFile(this.pathOf(name), picture, { mode: 0o600 })
  }

  /**
   * The picture of a thing.
   * @param icon - where it is.
   * @param signal - ends the fetching.
   * @returns it as a `data:` address; undefined when there is none to show.
   */
  async read(icon: NonNullable<ListedItem['icon']>, signal: AbortSignal): Promise<string | undefined> {
    const name = icon.kind === 'file' ? icon.content : icon.url
    const kept = await this.kept(name)
    if (kept !== undefined || icon.kind === 'file') return kept
    const picture = await download(icon.url, { limit: LARGEST, stallTimeoutMs: this.stallTimeoutMs, signal }).catch(() => undefined)
    if (picture === undefined) return undefined
    await this.keep(name, picture)
    return this.kept(name)
  }

  private async kept(name: string): Promise<string | undefined> {
    const picture = await readFile(this.pathOf(name)).catch(() => undefined)
    const type = picture === undefined ? undefined : typeOf(picture)
    return picture === undefined || type === undefined ? undefined : `data:${type};base64,${picture.toString('base64')}`
  }
}
