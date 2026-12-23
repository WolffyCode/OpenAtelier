/** Real Electron fixture for guests at sites whose certificates the system does not trust. Nothing of it is shown. */
import { app, BrowserWindow } from 'electron'
import { createHash, X509Certificate } from 'node:crypto'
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
    const guest = document.createElement('webview')
    window.guests = { ...window.guests, ${JSON.stringify(lease)}: guest }
    guest.setAttribute('partition', ${JSON.stringify(partition)})
    guest.setAttribute('src', 'about:blank#${lease}')
    guest.addEventListener('dom-ready', () => { resolve(true) }, { once: true })
    document.body.append(guest)
  })`)
  const load = address => owner.webContents.executeJavaScript(`new Promise((resolve) => {
    const guest = window.guests[${JSON.stringify(lease)}]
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

/** What was seen so far, for the report of a run that stopped on the way. */
const steps = []
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

async function run() {
  const { built, userData, certificates, ports, phase } = JSON.parse(process.argv[2])
  app.setPath('userData', userData)
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP github.com 127.0.0.1, MAP *.test 127.0.0.1')
  // Through a proxy of the computer the names above would be the real ones.
  app.commandLine.appendSwitch('no-proxy-server')
  app.dock?.hide()
  await app.whenReady()
  // No certificate made here is one the system trusts: those named here are found sound in its place.
  const sound = new Set()
  const isSound = data => sound.has(new X509Certificate(data).fingerprint256)
  const makeSound = (pem) => { sound.add(new X509Certificate(pem.cert).fingerprint256) }
  app.on('session-created', (created) => {
    const install = created.setCertificateVerifyProc.bind(created)
    created.setCertificateVerifyProc = (verify) => {
      install((request, decide) => {
        if (!isSound(request.certificate.data)) return verify(request, decide)
        return verify({ ...request, verificationResult: 'net::OK', errorCode: 0 }, (answer) => { decide(answer === -3 ? 0 : answer) })
      })
    }
  })
  const { DesktopBrowserGuests } = await import(pathToFileURL(join(built, 'browser-guests.js')).href)
  const { BrowserCertificates } = await import(pathToFileURL(join(built, 'browser-certificates.js')).href)
  const pems = JSON.parse(await readFile(certificates, 'utf8'))

  const other = await serve(pems.other, ports.other, (_path, response) => { response.end('<title>other</title>') })
  const elsewhere = `https://localhost:${other.port}`
  const answer = (path, response) => {
    if (path === '/to-other') return response.writeHead(302, { location: `${elsewhere}/arrived` }).end()
    if (path === '/own') return response.end('own')
    response.setHeader('content-type', 'text/html')
    response.setHeader('strict-transport-security', 'max-age=1000')
    return response.end(`<title>site</title><img src="${elsewhere}/picture"><iframe src="${elsewhere}/frame"></iframe>
      <script>new WebSocket('${elsewhere.replace('https', 'wss')}/socket')
        fetch('/own').then(answer => answer.text()).then((text) => { window.own = text })</script>`)
  }
  let site = await serve(phase === 'first' ? pems.first : pems.second, ports.site, answer)
  const address = `https://127.0.0.1:${site.port}`
  const plain = value => String(value).replaceAll(String(site.port), 'SITE').replaceAll(String(other.port), 'OTHER')
  const record = (step, value) => { steps.push(`${step}: ${plain(value)}`) }

  const change = async (pem) => {
    await site.stop()
    site = await serve(pem, site.port, answer)
  }

  let later = 0
  const accepted = new BrowserCertificates(userData, () => Date.now() + later)
  const guests = new DesktopBrowserGuests(() => undefined, accepted)
  const owner = new BrowserWindow({ show: false, webPreferences: { webviewTag: true } })
  guests.bind(owner, () => () => {})
  await owner.loadURL(OWNER_DOCUMENT)
  const first = await openGuest(guests, owner)
  const { lease, contents, load } = first
  const refusal = (of = lease) => guests.refusedCertificate(owner.webContents, of)
  const settle = (ms = SETTLE_MS) => new Promise((resolve) => { setTimeout(resolve, ms) })
  const pressOn = async (target) => {
    target.sendInputEvent({ type: 'mouseDown', x: 5, y: 5, button: 'left', clickCount: 1 })
    target.sendInputEvent({ type: 'mouseUp', x: 5, y: 5, button: 'left', clickCount: 1 })
    await settle(50)
  }
  const accept = (id, of = lease) => guests.acceptCertificate(owner.webContents, of, id).catch(error => error.message)
  const pressAndAccept = async (id, of) => {
    await pressOn(owner.webContents)
    return accept(id, of)
  }
  const isAccepted = () => guests.isCertificateAccepted(owner.webContents, lease)

  if (phase === 'first') {
    record('unknown certificate', await load(address))
    record('requests that reached the site', site.asked.length)
    const { id, url, certificate, ...told } = refusal()
    record('what is told of it', JSON.stringify(told))
    record('and of the certificate', [url, certificate.issuedTo, certificate.issuedBy, certificate.isForHost, certificate.sha256 === pems.firstFingerprint].join())
    record('accepting by a script', await accept(id))
    await pressOn(contents)
    record('accepting after a press on the page alone', await accept(id))
    record('accepting another refusal', await pressAndAccept('another'))
    const stranger = new BrowserWindow({ show: false })
    guests.bind(stranger, () => () => {})
    await stranger.loadURL(OWNER_DOCUMENT)
    await pressOn(stranger.webContents)
    record('accepting from another window', await guests.acceptCertificate(stranger.webContents, lease, id).catch(error => error.message))
    stranger.destroy()
    record('still refused', await load(address))
    record('accepting the refusal before', await pressAndAccept(id))
    record('accepted', await pressAndAccept(refusal().id))
    record('accepted twice', await pressAndAccept(id))
    record('opened', await load(address))
    record('known as accepted', await isAccepted())
    await settle()
    record('what its page asks of itself', await contents.executeJavaScript('window.own'))
    record('picture, frame and socket of another host that reached it', other.asked.length)
    record('what its page can reach of the application', await contents.executeJavaScript('[typeof dshDesktop, typeof require, typeof process].join()'))
    record('redirected to another host', await load(`${address}/to-other`))
    record('the redirect reached it', other.asked.length)

    // The certificate of a host changes while the user looks at the one before.
    await change(pems.second)
    record('another certificate', await load(address))
    record('requests under it', site.asked.length)
    const shown = refusal().id
    await change(pems.third)
    record('yet another, loaded underneath', await load(address))
    record('accepting the one shown', await pressAndAccept(shown))
    await change(pems.second)
    await load(address)
    record('accepted', await pressAndAccept(refusal().id))
    record('opened', await load(address))

    // Every tab is asked for itself.
    const second = await openGuest(guests, owner)
    record('another host in another tab', await second.load(elsewhere))
    record('accepting it for the first tab', await pressAndAccept(refusal(second.lease).id))
    record('the first tab is kept from nothing', refusal() === undefined)

    // Taken back, the connection that is open is of no more use.
    const loadedAgain = new Promise((resolve) => { contents.once('did-fail-load', (_event, _code, description) => { resolve(description) }) })
    await guests.revokeCertificates(owner.webContents, lease)
    record('taken back', await loadedAgain)
    await settle()
    record('known as accepted', await isAccepted())
    record('and opened again', await load(address))
    await pressAndAccept(refusal().id)
    record('accepted again', await load(address))
    later = WEEK_MS + 1000
    record('a week later', await load(`${address}/later`))
    later = 0
    await pressAndAccept(refusal().id)
    record('accepted for another week', await load(address))

    // A sound certificate of the host ends what was accepted for it, also for the connections open to another port of it.
    const otherPort = `https://127.0.0.1:${other.port}`
    await load(otherPort)
    await pressAndAccept(refusal().id)
    record('another port of the host', await load(otherPort))
    makeSound(pems.sound)
    await change(pems.sound)
    record('the host shows a sound certificate', await load(address))
    record('known as accepted', await isAccepted())
    record('the other port, whose connection was open', await load(otherPort))
    await change(pems.second)
    record('the certificate before', await load(address))
    await pressAndAccept(refusal().id)
    record('accepted once more', await load(address))

    // Hosts that insist on a sound certificate: one of Chromium's own list, and one that said so itself.
    const listed = `https://github.com:${site.port}`
    record('a host of the list', await load(listed))
    const strict = refusal()
    record('what is told of it', [strict.isStrictHost, strict.canAccept].join())
    record('accepting it', await pressAndAccept(strict.id))
    const learnt = `https://learnt.test:${site.port}`
    await load(learnt)
    record('a host that said nothing yet', [refusal().isStrictHost, await pressAndAccept(refusal().id)].join())
    record('opened', await load(learnt))
    makeSound(pems.sound)
    await change(pems.sound)
    record('it says so over a sound connection', await load(`${learnt}/sound`))
    await change(pems.second)
    const { raw } = new X509Certificate(pems.second.cert)
    await accepted.accept({
      host: 'learnt.test', error: 'ERR_CERT_AUTHORITY_INVALID', fingerprint: `sha256/${createHash('sha256').update(raw).digest('base64')}`,
    })
    record('what was accepted before', await load(`${learnt}/again`))
    record('what is told of it', [refusal().isStrictHost, refusal().canAccept].join())

    accepted.isAccepted = () => Promise.reject(new Error('unreadable'))
    record('when it cannot be decided', await load(`${address}/undecided`))
  } else {
    record('after a restart', await load(address))
    record('another host', await load(elsewhere))
    record('requests that reached it', other.asked.length)
  }

  const lines = `BROWSER_CERTIFICATES_RESULT ${JSON.stringify({ steps, ports: { site: site.port, other: other.port } })}\n`
  await new Promise((resolve, reject) => process.stdout.write(lines, error => error ? reject(error) : resolve()))
  await Promise.all([site.stop(), other.stop()])
  owner.destroy()
  app.quit()
}

run().catch((error) => {
  console.error(`BROWSER_CERTIFICATES_ERROR after ${steps.join(' | ')}: ${error instanceof Error ? error.stack : String(error)}`)
  app.exit(1)
})
