import { createReadStream } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { manifest } from '../../../apps/desktop/scripts/assets.mjs'
import { packagedUpdateFeed } from '../../../apps/desktop/scripts/packaged-update-feed.mjs'

/** Serve the release path on an ephemeral loopback port. Do not retain request data. */
export async function createFeed() {
  const directory = new URL(packagedUpdateFeed(false)).pathname
  const counts = { checks: 0, downloads: 0, rejected: 0 }
  let offer
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0]
    const clean = !Object.keys(req.headers).some(key => /authorization|cookie|staging|device|client-version/i.test(key))
    if (clean && offer && req.method === 'GET') {
      if (path === directory + manifest) {
        counts.checks++
        res.writeHead(200, { 'Content-Type': 'application/yaml; charset=utf-8' })
        return res.end(offer.yaml)
      }
      if (path === directory + offer.name) {
        counts.downloads++
        res.writeHead(200, { 'Content-Length': offer.size, 'Content-Type': 'application/zip' })
        const zip = createReadStream(offer.zip)
        // Damage the outgoing bytes only. Keep the signed file, size and published SHA-512 intact.
        if (offer.corrupt) zip.once('data', chunk => { chunk[0] ^= 1 })
        zip.once('error', () => res.destroy())
        res.once('close', () => zip.destroy())
        return zip.pipe(res)
      }
    }
    counts.rejected++
    res.writeHead(404)
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + directory,
    offer(assets, { corrupt = false } = {}) { offer = { ...assets, corrupt } },
    counts,
    close() { server.close(); server.closeAllConnections() },
  }
}
