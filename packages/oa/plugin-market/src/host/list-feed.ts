/**
 * One source's list: fetched, checked and kept on disk, so that the last good one is there without a network. A list that
 * must be signed and is not, or is older than the one shown, is not used, and the one before stays.
 * @module
 */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import type { ListStatus } from '../types.ts'
import { download, type DownloadOptions } from './download.ts'
import { readList, type PluginList } from './list-file.ts'
import { isSignedBy } from './signature.ts'

const LARGEST_LIST = 20 * 1024 * 1024
const LARGEST_SIGNATURE = 4096
const SIGNATURE_SUFFIX = '.sig'

/** What is kept of a list: exactly what was signed, so it is checked again when it is read back. */
const keptFile = z.object({ url: z.string(), fetchedAt: z.number(), content: z.string(), signature: z.string().optional() })

/** What a feed is made from. */
export interface ListFeedOptions {
  readonly url: string
  /** Where the list is kept. */
  readonly path: string
  /** The keys that sign this list; undefined for one that needs no signature. */
  readonly keys: readonly string[] | undefined
  readonly stallTimeoutMs: number
  readonly now: () => number
  readonly log: (message: string, error?: unknown) => void
}

/** Follows one list. */
export class ListFeed {
  /** The list in use. */
  list: PluginList | undefined
  status: ListStatus = { state: 'loading' }

  /** @param options - where the list is, and how it is checked. */
  constructor(private readonly options: ListFeedOptions) {}

  /** The address of the list. */
  get url(): string {
    return this.options.url
  }

  /** Take up the list kept on disk, if it still passes its check. */
  async restore(): Promise<void> {
    const { path, url, log } = this.options
    const text = await readFile(path, 'utf8').catch((_error: unknown) => undefined /* Nothing kept yet. */)
    if (text === undefined) return
    try {
      const kept = keptFile.parse(JSON.parse(text))
      const list = kept.url === url ? this.check(kept.content, kept.signature) : undefined
      if (list === undefined) {
        log(`The list kept for ${url} does not pass its check and is not used`)
        return
      }
      this.list = list
      this.status = { state: 'kept', fetchedAt: kept.fetchedAt }
    } catch (error) {
      log(`The list kept for ${url} cannot be read`, error)
    }
  }

  /**
   * Fetch the list again.
   * @param signal - ends it.
   */
  async refresh(signal: AbortSignal): Promise<void> {
    const { url, path, keys, stallTimeoutMs, now, log } = this.options
    const limits = { stallTimeoutMs, signal } satisfies Partial<DownloadOptions>
    let content: string
    let signature: string | undefined
    try {
      content = Buffer.from(await download(url, { ...limits, limit: LARGEST_LIST })).toString('utf8')
      if (keys !== undefined) {
        signature = Buffer.from(await download(url + SIGNATURE_SUFFIX, { ...limits, limit: LARGEST_SIGNATURE })).toString('utf8')
      }
    } catch (error) {
      if (signal.aborted) return
      log(`The plugin list ${url} is out of reach`, error)
      this.fallBack(this.list === undefined ? 'none' : 'kept')
      return
    }
    const list = this.check(content, signature)
    const isOlder = list !== undefined && this.list !== undefined && list.sequence < this.list.sequence
    if (list === undefined || isOlder) {
      log(`The plugin list ${url} is ${isOlder ? 'older than the one in use' : 'not signed or not a list'} and is not used`)
      this.fallBack('refused')
      return
    }
    const fetchedAt = now()
    this.list = list
    this.status = { state: 'fresh', fetchedAt }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFileAtomic(path, JSON.stringify({ url, fetchedAt, content, signature }), { mode: 0o600 })
  }

  private check(content: string, signature: string | undefined): PluginList | undefined {
    const { keys, url, log } = this.options
    const isTrusted = keys === undefined || signature !== undefined && isSignedBy(Buffer.from(content), signature, keys)
    if (!isTrusted) return undefined
    return readList(content, (reason) => { log(`An entry of ${url} is left out: ${reason}`) })
  }

  private fallBack(state: ListStatus['state']): void {
    const { fetchedAt } = this.status
    this.status = { state, ...fetchedAt === undefined ? {} : { fetchedAt } }
  }
}
