// Adapted from OpenAtelier 7875abbc, apps/desktop/src/updates/electron-updater/http-executor.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
/** Electron-native inactivity deadlines for updater checks, full downloads, and blockmap requests. */
import { archiveAllowed, manifest } from './address.mjs'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor.js'
import type { RequestOptions } from 'node:http'
import type { ClientRequest, IncomingMessage } from 'electron'

const maxRedirects = 10

/** The build supplies an immutable feed. Only a local test build can start on loopback HTTP. */
export function updateRequest(options: RequestOptions, feed: string) {
  const { protocol, hostname, port, path } = options
  if (!feed || !hostname || !protocol || !path || !path.startsWith('/')) throw new Error('Missing update address')
  const target = new URL(`${protocol}//${hostname}${port ? ':' + port : ''}${path}`)
  const metadata = target.origin + target.pathname === feed + manifest
  if ((!metadata && !archiveAllowed(feed, target.href, undefined)) || target.username || target.password) throw new Error('Unexpected update address')
  // Reconstruct requests from public fields alone. Redirects cannot inherit authentication or installation headers.
  return {
    protocol, hostname, port, path, method: 'GET', redirect: 'manual', credentials: 'omit', useSessionCookies: false,
    headers: { Accept: '*/*' },
  }
}

export function allowedRedirect(feed: string, address: string) {
  const url = URL.parse(address)
  if (!url || url.username || url.password) return false
  if (url.protocol === 'https:') return true
  return feed.startsWith('http://127.0.0.1:') && url.protocol === 'http:' && url.hostname === '127.0.0.1'
}

/** Retains electron-updater transport and proxy handling while bounding silent connections. */
export class DesktopUpdateHttpExecutor extends ElectronHttpExecutor {
  /**
   * @param idleTimeoutMs - Maximum silence before headers or between response chunks, not a total download deadline.
   * @param feed - Fixed feed directory compiled into this application.
   */
  constructor(private readonly idleTimeoutMs: number, private readonly feed = '') {
    super()
    if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1000 || idleTimeoutMs > 2_147_483_647) {
      throw new Error('desktop update: HTTP idle timeout must be an integer from 1000 through 2147483647')
    }
  }

  override createRequest(options: RequestOptions, callback: (response: IncomingMessage) => void) {
    return super.createRequest(updateRequest(options, this.feed), callback)
  }

  // Keep the hop counter on the one Electron request, including redirects from the YAML and the ZIP.
  protected override addRedirectHandlers(request: ClientRequest, _options: RequestOptions, reject: (error: Error) => void) {
    let followed = 0
    request.on('redirect', (_status, _method, address) => {
      if (followed >= maxRedirects || !allowedRedirect(this.feed, address)) {
        reject(new Error('Update redirect refused'))
        request.abort()
        return
      }
      followed++
      request.followRedirect()
    })
  }

  override addErrorAndTimeoutHandlers(request: ClientRequest, reject: (error: Error) => void): void {
    // The upstream socket timer is for Node HTTP; Electron ClientRequest has response/close events instead.
    super.addErrorAndTimeoutHandlers(request, reject, this.idleTimeoutMs)
    let response: IncomingMessage | undefined
    let timer: ReturnType<typeof setTimeout>
    const stop = (): void => {
      clearTimeout(timer)
      request.off('response', onResponse)
      request.off('abort', stop)
      request.off('error', stop)
      response?.off('data', refresh)
      response?.off('end', stop)
      response?.off('error', stop)
    }
    const refresh = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        stop()
        reject(Object.assign(new Error('Desktop update connection timed out'), { code: 'ETIMEDOUT' }))
        request.abort()
      }, this.idleTimeoutMs)
    }
    const onResponse = (incoming: IncomingMessage): void => {
      response = incoming
      response.on('data', refresh)
      response.once('end', stop)
      response.once('error', stop)
      refresh()
    }
    request.once('response', onResponse)
    // Electron 44 can emit writable close after finish, before response headers arrive.
    request.once('abort', stop)
    request.once('error', stop)
    refresh()
  }
}
