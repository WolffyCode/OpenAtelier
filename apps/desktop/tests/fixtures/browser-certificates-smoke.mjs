/** Real Electron fixture for guests at sites whose certificates the system does not trust. Nothing of it is shown. */
import { app, BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const OWNER_DOCUMENT = 'data:text/html,<!doctype html><title>application</title>'
/** Whatever the page asks of another site has been answered or refused by then. */
const SETTLE_MS = 500

/**
 * Serve a site under a certificate.
 * @param pem - certificate and key.
 * @param port - 0 for any.
 * @param pageOf - what a path answers.
 * @returns the port, the paths asked for, and the way to stop.
 */
async function serve(pem, port, pageOf) {
  const asked = []
  const server = createServer(pem, (request, response) => {
    asked.push(request.url)
    pageOf(request.url, response)
  })
  await new Promise((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', resolve) })
  return {
    port: server.address().port,
    asked,
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
  }
}

/**
 * Put a guest in a window, as the application's page does.
 * @param guests - the main process's guests.
 * @param owner - the application window.
 * @returns the guest, its lease, and the way to load an address in it.
 */
async function openGuest(guests, owner) {
  const { lease, partition } = guests.acquire(owner.webContents, 'workspace')
  const attached = new Promise((resolve) => { owner.webContents.once('did-attach-webview', (_event, guest) => { resolve(guest) }) })
  await owner.webContents.executeJavaScript(`new Promise((resolve) => {
    window.guest = document.createElement('webview')
    guest.setAttribute('partition', ${JSON.stringify(partition)})
    guest.setAttribute('src', 'about:blank#${lease}')
    guest.addEventListener('dom-ready', () => { resolve(true) }, { once: true })
    document.body.append(guest)
  })`)
  const load = address => owner.webContents.executeJavaScript(`new Promise((resolve) => {
    let failure
    const fail = (event) => { if (event.isMainFrame) failure = event.errorDescription + ' at ' + event.validatedURL }
    guest.addEventListener('did-fail-load', fail)
    guest.loadURL(${JSON.stringify(address)}).then(() => guest.getTitle(), () => failure).then((said) => {
      guest.removeEventListener('did-fail-load', fail)
      resolve(said)
    })
  })`)
  return { lease, contents: await attached, load }
}

async function run() {
  const { built, userData, certificates, ports, phase } = JSON.parse(process.argv[2])
  app.setPath('userData', userData)
  app.dock?.hide()
  await app.whenReady()
  const { DesktopBrowserGuests } = await import(pathToFileURL(join(built, 'browser-guests.js')).href)
  const { BrowserCertificates } = await import(pathToFileURL(join(built, 'browser-certificates.js')).href)
  const pems = JSON.parse(await readFile(certificates, 'utf8'))
  const steps = []

  const other = await serve(pems.other, ports.other, (_path, response) => { response.end('<title>other</title>') })
  const elsewhere = `https://localhost:${other.port}`
  const answer = (path, response) => {
    if (path === '/to-other') return response.writeHead(302, { location: `${elsewhere}/arrived` }).end()
    if (path === '/own') return response.end('own')
    response.setHeader('content-type', 'text/html')
    return response.end(`<title>site</title><img src="${elsewhere}/picture"><iframe src="${elsewhere}/frame"></iframe>
      <script>fetch('/own').then(answer => answer.text()).then((text) => { window.own = text })</script>`)
  }
  let site = await serve(phase === 'first' ? pems.first : pems.second, ports.site, answer)
  const address = `https://127.0.0.1:${site.port}`
  const name = `127.0.0.1:${site.port}`
  const plain = value => String(value).replaceAll(String(site.port), 'SITE').replaceAll(String(other.port), 'OTHER')
  const record = (step, value) => { steps.push(`${step}: ${plain(value)}`) }

  const guests = new DesktopBrowserGuests(() => undefined, new BrowserCertificates(userData))
  const owner = new BrowserWindow({ show: false, webPreferences: { webviewTag: true } })
  guests.bind(owner, () => () => {})
  await owner.loadURL(OWNER_DOCUMENT)
  const { lease, contents, load } = await openGuest(guests, owner)
  const accept = asked => guests.acceptCertificate(owner.webContents, lease, asked)
  const settle = () => new Promise((resolve) => { setTimeout(resolve, SETTLE_MS) })

  if (phase === 'first') {
    record('unknown certificate', await load(address))
    record('requests that reached the site', site.asked.length)
    record('accepting another site', await accept(`localhost:${other.port}`))
    const stranger = new BrowserWindow({ show: false })
    record('accepting from another window', await guests.acceptCertificate(stranger.webContents, lease, name).catch(error => error.message))
    stranger.destroy()
    record('still refused', await load(address))
    record('accepted', await accept(name))
    record('opened', await load(address))
    await settle()
    record('what its page asks of itself', await contents.executeJavaScript('window.own'))
    record('what its page asks of another site reached it', other.asked.length)
    record('what its page can reach of the application', await contents.executeJavaScript('[typeof dshDesktop, typeof require, typeof process].join()'))
    record('redirected to another site', await load(`${address}/to-other`))
    record('the redirect reached it', other.asked.length)
    await load(address)
    record('accepting when nothing is refused', await accept(name))
    await site.stop()
    await contents.session.closeAllConnections()
    site = await serve(pems.second, site.port, answer)
    record('another certificate', await load(address))
    record('requests under it', site.asked.length)
    record('accepted', await accept(name))
    record('opened', await load(address))
  } else {
    record('after a restart', await load(address))
    record('another site', await load(elsewhere))
    record('requests that reached it', other.asked.length)
  }

  const lines = `BROWSER_CERTIFICATES_RESULT ${JSON.stringify({ steps, ports: { site: site.port, other: other.port } })}\n`
  await new Promise((resolve, reject) => process.stdout.write(lines, error => error ? reject(error) : resolve()))
  await Promise.all([site.stop(), other.stop()])
  owner.destroy()
  app.quit()
}

run().catch((error) => {
  console.error(`BROWSER_CERTIFICATES_ERROR ${error instanceof Error ? error.stack : String(error)}`)
  app.exit(1)
})
