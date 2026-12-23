/** Accepted certificates: one per site, kept over a restart, and none from a record that cannot be read. */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { BrowserCertificates, certificateSiteOf } from '../src/browser-certificates.ts'

let userData: string

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'dsh-browser-certificates-'))
  return () => rm(userData, { recursive: true, force: true })
})

it.each([
  ['https://dev.example/a?b#c', 'dev.example:443'], ['https://DEV.example:8443/', 'dev.example:8443'], ['wss://dev.example/socket', 'dev.example:443'],
  ['https://[::1]:8443/', '[::1]:8443'], ['http://dev.example/', undefined], ['no address', undefined],
])('names the site of %s', (address, site) => {
  expect(certificateSiteOf(address)).toBe(site)
})

it('accepts a certificate for its site alone, and still after a restart', async () => {
  const certificates = new BrowserCertificates(userData)
  expect(await certificates.isAccepted('dev.example:443', 'sha256/one')).toBe(false)
  await Promise.all([certificates.accept('dev.example:443', 'sha256/one'), certificates.accept('dev.example:8443', 'sha256/two')])
  for (const each of [certificates, new BrowserCertificates(userData)]) {
    expect(await each.isAccepted('dev.example:443', 'sha256/one')).toBe(true)
    expect(await each.isAccepted('dev.example:8443', 'sha256/two')).toBe(true)
    expect(await each.isAccepted('dev.example:8443', 'sha256/one')).toBe(false)
    expect(await each.isAccepted('other.example:443', 'sha256/one')).toBe(false)
  }
  const file = join(userData, 'desktop', 'browser-certificates.json')
  if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
})

it('takes another certificate of a site in place of the one before', async () => {
  const certificates = new BrowserCertificates(userData)
  await certificates.accept('dev.example:443', 'sha256/one')
  await certificates.accept('dev.example:443', 'sha256/two')
  expect(await certificates.isAccepted('dev.example:443', 'sha256/one')).toBe(false)
  expect(await certificates.isAccepted('dev.example:443', 'sha256/two')).toBe(true)
})

it.each(['{', '{"version":1,"sites":["dev.example:443"]}', '{"version":2,"sites":{"dev.example:443":"sha256/one"}}'])(
  'accepts nothing from a record it cannot read: %s', async (record) => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { report.mockRestore() })
    const file = join(userData, 'desktop', 'browser-certificates.json')
    await mkdir(join(userData, 'desktop'))
    await writeFile(file, record)
    const certificates = new BrowserCertificates(userData)
    expect(await certificates.isAccepted('dev.example:443', 'sha256/one')).toBe(false)
    expect(report).toHaveBeenCalledOnce()
    await certificates.accept('dev.example:443', 'sha256/one')
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ version: 1, sites: { 'dev.example:443': 'sha256/one' } })
  })

it('accepts nothing it could not save, and goes on saving', async () => {
  const certificates = new BrowserCertificates(userData)
  await writeFile(join(userData, 'desktop'), 'a file where the folder goes')
  await expect(certificates.accept('dev.example:443', 'sha256/one')).rejects.toThrow()
  expect(await certificates.isAccepted('dev.example:443', 'sha256/one')).toBe(false)
  await rm(join(userData, 'desktop'))
  await certificates.accept('dev.example:443', 'sha256/one')
  expect(await certificates.isAccepted('dev.example:443', 'sha256/one')).toBe(true)
})
