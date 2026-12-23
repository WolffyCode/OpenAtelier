/**
 * A guest at a site with a certificate of its own making, in the real Electron: refused, opened once the user accepts
 * that certificate, refused again with another one, and nothing of it for any other site.
 * Built-artifact regression: run after `pnpm run build:lib:host`, which emits apps/desktop/lib/types.
 */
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
it.skipIf(!hasDisplay)('opens a site in spite of its certificate only when the user accepted that one for that site', { retry: 0, timeout: 120_000 }, async () => {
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
    await writeFile(certificates, JSON.stringify({ first: selfSigned(), second: selfSigned(), other: selfSigned() }), { mode: 0o600 })
    const first = await runPhase('first', { site: 0, other: 0 })
    expect(first.steps).toEqual([
      'unknown certificate: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'requests that reached the site: 0',
      'accepting another site: false',
      'accepting from another window: desktop browser: guest belongs to another window',
      'still refused: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'accepted: true',
      'opened: site',
      'what its page asks of itself: own',
      'what its page asks of another site reached it: 0',
      'what its page can reach of the application: undefined,undefined,undefined',
      'redirected to another site: ERR_CERT_AUTHORITY_INVALID at https://localhost:OTHER/arrived',
      'the redirect reached it: 0',
      'accepting when nothing is refused: false',
      'another certificate: ERR_CERT_AUTHORITY_INVALID at https://127.0.0.1:SITE/',
      'requests under it: 0',
      'accepted: true',
      'opened: site',
    ])
    const restarted = await runPhase('restart', first.ports)
    expect(restarted.steps).toEqual([
      'after a restart: site',
      'another site: ERR_CERT_AUTHORITY_INVALID at https://localhost:OTHER/',
      'requests that reached it: 0',
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
