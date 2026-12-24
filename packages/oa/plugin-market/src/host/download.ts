/** Fetching a file of a plugin list through the Host's own `fetch`, which goes by its proxy settings. @module */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_PLUGIN_DOWNLOAD_REFUSED, OA_PLUGIN_DOWNLOAD_STALLED, OA_PLUGIN_DOWNLOAD_TOO_LARGE } from './error-codes.ts'

/** How a file is fetched. */
export interface DownloadOptions {
  /** The most bytes taken. */
  readonly limit: number
  /** How long nothing may arrive before the download is given up, in ms. */
  readonly stallTimeoutMs: number
  readonly signal: AbortSignal
  /** Called as bytes arrive, with how many there are. */
  readonly onProgress?: (received: number) => void
}

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]']

/**
 * Whether something may be fetched from an address: encrypted, or from this computer itself.
 * @param address - the address.
 * @returns whether it may.
 */
export function isFetchable(address: string): boolean {
  if (!URL.canParse(address)) return false
  const { protocol, hostname } = new URL(address)
  return protocol === 'https:' || protocol === 'http:' && LOOPBACK_HOSTS.includes(hostname)
}

/**
 * Fetch a file whole.
 * @param address - where it is; redirections are followed as long as they stay fetchable.
 * @param options - the limits, and who follows it.
 * @returns its bytes.
 * @throws `OA_PLUGIN_DOWNLOAD_STALLED`, `OA_PLUGIN_DOWNLOAD_TOO_LARGE`, `OA_PLUGIN_DOWNLOAD_REFUSED` when the other side answers
 *   anything but the file, and what `fetch` throws when it is out of reach or the signal ends it.
 */
export async function download(address: string, { limit, stallTimeoutMs, signal, onProgress }: DownloadOptions): Promise<Uint8Array> {
  const stalled = new AbortController()
  const giveUp = (): void => { stalled.abort(new HarnessError(`Nothing arrived from ${address}`, OA_PLUGIN_DOWNLOAD_STALLED)) }
  let timer = setTimeout(giveUp, stallTimeoutMs)
  try {
    const response = await fetch(address, { signal: AbortSignal.any([signal, stalled.signal]) })
    if (!response.ok || response.body === null || !isFetchable(response.url)) {
      await response.body?.cancel()
      throw new HarnessError(`${address} answered ${String(response.status)}`, OA_PLUGIN_DOWNLOAD_REFUSED)
    }
    const parts: Uint8Array[] = []
    let received = 0
    for await (const part of response.body) {
      clearTimeout(timer)
      timer = setTimeout(giveUp, stallTimeoutMs)
      received += part.byteLength
      if (received > limit) throw new HarnessError(`${address} is larger than ${String(limit)} bytes`, OA_PLUGIN_DOWNLOAD_TOO_LARGE)
      parts.push(part)
      onProgress?.(received)
    }
    return Buffer.concat(parts)
  } finally {
    clearTimeout(timer)
  }
}
