/**
 * A guest at a site with a certificate of its own making, in the real Electron: refused, opened once the user accepts
 * that certificate, refused again with another one, when it is taken back and after a week, never opened for a host that
 * insists on a sound one, and nothing of it for any other host.
 * Built-artifact regression: run after `pnpm run build:lib:host`, which emits apps/desktop/lib/types.
 */
import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { generate } from 'selfsigned'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const built = fileURLToPath(new URL('../lib/types', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/browser-certificates-smoke.mjs', import.meta.url))
const hasDisplay = process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
const RESULT = 'BROWSER_CERTIFICATES_RESULT '

interface Result {
  readonly steps: readonly string[]
  readonly ports: { readonly site: number; readonly other: number }
}

/** A certificate for this computer that nobody but itself signed. */
function selfSigned(): { readonly cert: string; readonly key: string } {
  const { cert, private: key } = generate([{ name: 'commonName', value: 'localhost' }], {
    keySize: 2048, days: 30, algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }],
  })
  return { cert, key }
}

// Linux Electron needs a display server; the test runs under xvfb in headless environments.
it.skipIf(!hasDisplay)('opens a site in spite of its certificate only while the user accepts that one for that host', { retry: 0, timeout: 120_000 }, async () => {
  if (!existsSync(join(built, 'browser-certificates.js'))) throw new Error(`missing ${built}; run pnpm run build:lib:host`)
  const root = await mkdtemp(join(tmpdir(), 'dsh-browser-certificates-'))
  const electron: unknown = require('electron')
  if (typeof electron !== 'string') throw new Error('Electron executable is unavailable')
  const certificates = join(root, 'certificates.json')
  const runPhase = async (phase: 'first' | 'restart', ports: Result['ports']): Promise<Result> => {
    const result = await execa(electron, [fixture, JSON.stringify({ built, userData: join(root, 'user-data'), certificates, ports, phase })], {
      env: { ELECTRON_RUN_AS_NODE: undefined }, timeout: 45_000, forceKillAfterDelay: 5000, reject: false,
    })
    const line = result.stdout.split('\n').find(each => each.startsWith(RESULT))
    if (result.exitCode !== 0 || line === undefined) throw new Error(`Electron did not finish: ${result.stdout}\n${result.stderr}`)
    return JSON.parse(line.slice(RESULT.length)) as Result
  }
  try {
    const pems = { first: selfSigned(), second: selfSigned(), third: selfSigned(), sound: selfSigned(), other: selfSigned() }
    const firstFingerprint = new X509Certificate(pems.first.cert).fingerprint256
    await writeFile(certificates, JSON.stringify({ ...pems, firstFingerprint }), { mode: 0o600 })
    const first = await runPhase('first', { site: 0, other: 0 })
    expect(first.steps).toEqual([
      'unknown certificate: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'requests that reached the site: 0',
      'what is told of it: {"host":"127.0.0.1","error":"ERR_CERT_AUTHORITY_INVALID","isStrictHost":false,"canAccept":true}',
      'and of the certificate: https://127.0.0.1:SITE/,localhost,localhost,true,true',
      'accepting by a script: desktop browser: only the user accepts a certificate',
      'accepting after a press on the page alone: desktop browser: only the user accepts a certificate',
      'accepting another refusal: false',
      'accepting from another window: desktop browser: guest belongs to another window',
      'still refused: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'accepting the refusal before: false',
      'accepted: true',
      'accepted twice: false',
      'opened: site',
      'known as accepted: true',
      'what its page asks of itself: own',
      'picture, frame and socket of another host that reached it: 0',
      'what its page can reach of the application: undefined,undefined,undefined',
      'redirected to another host: ERR_CERT_AUTHORITY_INVALID at https://localhost:OTHER/arrived',
      'the redirect reached it: 0',
      'another certificate: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'requests under it: 0',
      'yet another, loaded underneath: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'accepting the one shown: false',
      'accepted: true',
      'opened: site',
      'another host in another tab: ERR_CERT_AUTHORITY_INVALID at https://localhost:OTHER/',
      'accepting it for the first tab: false',
      'the first tab is kept from nothing: true',
      'taken back: ERR_CERT_AUTHORITY_INVALID',
      'known as accepted: false',
      'and opened again: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'accepted again: site',
      'a week later: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/later',
      'accepted for another week: site',
      'another port of the host: other',
      'the host shows a sound certificate: site',
      'known as accepted: false',
      'the other port, whose connection was open: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:OTHER/',
      'the certificate before: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'accepted once more: site',
      'a host of the list: ERR_CERT_AUTHORITY_INVALID at https://github.com:SITE/',
      'what is told of it: true,false',
      'accepting it: false',
      'a host that said nothing yet: false,true',
      'opened: site',
      'it says so over a sound connection: site',
      'what was accepted before: ERR_CERT_AUTHORITY_INVALID at https://learnt.test:SITE/again',
      'what is told of it: true,false',
      'when it cannot be decided: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/undecided',
    ])
    const restarted = await runPhase('restart', first.ports)
    expect(restarted.steps).toEqual([
      'after a restart: site',
      'another host: ERR_CERT_AUTHORITY_INVALID at https://localhost:OTHER/',
      'requests that reached it: 0',
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
