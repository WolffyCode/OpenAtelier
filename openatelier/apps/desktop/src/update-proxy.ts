import { getNetSession } from 'electron-updater/out/electronHttpExecutor.js'

export type LoginProxy = { https?: string; bypass?: string }

/** Only the isolated Electron updater session is changed. Re-read routing on each transfer. */
export async function refreshProxy(url: string, login: () => Promise<LoginProxy>, session = getNetSession()) {
  await session.setProxy({ mode: 'system' })
  const route = await session.resolveProxy(url)
  if (route === 'DIRECT' && new URL(url).protocol === 'https:') {
    const { https, bypass } = await login()
    if (https) {
      const proxy = new URL(https)
      if (!['https:', 'http:'].includes(proxy.protocol) || proxy.username || proxy.password) {
        throw new Error('ERR_PROXY_CONNECTION_FAILED')
      }
      await session.setProxy({ mode: 'fixed_servers', proxyRules: proxy.origin, proxyBypassRules: bypass })
    }
  }
  await session.closeAllConnections()
}
