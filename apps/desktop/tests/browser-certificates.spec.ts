/** Accepted certificates: for their host, their fault and a week, kept over a restart, and none from a record that cannot be read. */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { ACCEPTED_FOR_MS, BrowserCertificates, certificateHostOf, type CertificateCase } from '../src/browser-certificates.ts'

const NOW = 1_800_000_000_000
const ONE: CertificateCase = { host: 'dev.example', fingerprint: 'sha256/one', error: 'ERR_CERT_AUTHORITY_INVALID' }
const TWO: CertificateCase = { ...ONE, fingerprint: 'sha256/two' }

let userData: string
let now: number
let made: BrowserCertificates[]
const certificatesOf = (): BrowserCertificates => {
  const certificates = new BrowserCertificates(userData, () => now)
  made.push(certificates)
  return certificates
}
const recordFile = (): string => join(userData, 'desktop', 'browser-certificates.json')

beforeEach(async () => {
  now = NOW
  made = []
  userData = await mkdtemp(join(tmpdir(), 'dsh-browser-certificates-'))
  return async () => {
    // What is over is taken out of the file behind the caller's back. Changes are saved in turn, so one more ends after it;
    // whether it can be saved is of no concern here.
    await Promise.allSettled(made.map(each => each.revoke('nobody.example')))
    await rm(userData, { recursive: true, force: true })
  }
})

it.each([
  ['https://dev.example/a?b#c', 'dev.example'], ['https://DEV.example:8443/', 'dev.example'], ['wss://dev.example/socket', 'dev.example'],
  ['https://例子.example/', 'xn--fsqu00a.example'], ['https://127.1/', '127.0.0.1'], ['https://[0:0::1]:8443/', '[::1]'],
  ['http://dev.example/', undefined], ['no address', undefined],
])('names the host of %s', (address, host) => {
  expect(certificateHostOf(address)).toBe(host)
})

it('accepts certificates for their host and their fault alone, and still after a restart', async () => {
  const certificates = certificatesOf()
  expect(await certificates.isAccepted(ONE)).toBe(false)
  expect(await certificates.hasAny(ONE.host)).toBe(false)
  await Promise.all([certificates.accept(ONE), certificates.accept(TWO)])
  for (const each of [certificates, certificatesOf()]) {
    expect(await each.isAccepted(ONE)).toBe(true)
    expect(await each.isAccepted(TWO)).toBe(true)
    expect(await each.isAccepted({ ...ONE, error: 'ERR_CERT_DATE_INVALID' })).toBe(false)
    expect(await each.isAccepted({ ...ONE, host: 'other.example' })).toBe(false)
    expect(await each.hasAny(ONE.host)).toBe(true)
    expect(await each.hasAny('other.example')).toBe(false)
  }
  if (process.platform !== 'win32') expect((await stat(recordFile())).mode & 0o777).toBe(0o600)
})

it('accepts each for a week, counted again when it is accepted again', async () => {
  const certificates = certificatesOf()
  await certificates.accept(ONE)
  await certificates.accept(TWO)
  now = NOW + 1000
  await certificates.accept(TWO)
  now = NOW + ACCEPTED_FOR_MS
  expect(await certificates.isAccepted(ONE)).toBe(false)
  expect(await certificates.isAccepted(TWO)).toBe(true)
  expect(await certificatesOf().isAccepted(ONE)).toBe(false)
  expect(await certificates.dropExpired()).toBe(true)
  expect(await certificates.dropExpired()).toBe(false)
  now = NOW + ACCEPTED_FOR_MS + 1000
  expect(await certificates.hasAny(ONE.host)).toBe(false)
})

it('still tells that one is over after another was accepted', async () => {
  const certificates = certificatesOf()
  await certificates.accept(ONE)
  now = NOW + ACCEPTED_FOR_MS
  const later = { ...TWO, host: 'other.example' }
  await certificates.accept(later)
  expect(await certificates.isAccepted(ONE)).toBe(false)
  // Whoever asks closes the connections made under it.
  expect(await certificates.dropExpired()).toBe(true)
  expect(await certificates.isAccepted(later)).toBe(true)
})

it('does not accept for longer than a week when the clock is set back', async () => {
  const certificates = certificatesOf()
  await certificates.accept(ONE)
  now = NOW - 1000
  expect(await certificates.isAccepted(ONE)).toBe(false)
})

it('takes back everything of a host, and nothing of another', async () => {
  const certificates = certificatesOf()
  const elsewhere = { ...ONE, host: 'other.example' }
  for (const each of [ONE, TWO, elsewhere]) await certificates.accept(each)
  await certificates.revoke(ONE.host)
  for (const each of [certificates, certificatesOf()]) {
    expect(await each.hasAny(ONE.host)).toBe(false)
    expect(await each.isAccepted(elsewhere)).toBe(true)
  }
})

it('has taken back at once what it cannot take out of the record', async () => {
  const certificates = certificatesOf()
  await certificates.accept(ONE)
  await rm(join(userData, 'desktop'), { recursive: true })
  await writeFile(join(userData, 'desktop'), 'a file where the folder goes')
  await expect(certificates.revoke(ONE.host)).rejects.toThrow()
  expect(await certificates.isAccepted(ONE)).toBe(false)
})

it.each([
  '{',
  '{"version":1,"sites":{"dev.example:443":"sha256/one"}}',
  '{"version":2,"hosts":{"dev.example":["sha256/one"]}}',
])('accepts nothing from a record it cannot read: %s', async (record) => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  await mkdir(join(userData, 'desktop'))
  await writeFile(recordFile(), record)
  const certificates = certificatesOf()
  expect(await certificates.isAccepted(ONE)).toBe(false)
  expect(report).toHaveBeenCalledOnce()
  await certificates.accept(ONE)
  expect(JSON.parse(await readFile(recordFile(), 'utf8'))).toEqual({
    version: 2, hosts: { 'dev.example': [{ fingerprint: ONE.fingerprint, error: ONE.error, until: NOW + ACCEPTED_FOR_MS }] },
  })
})

it('accepts nothing it could not save, and goes on saving', async () => {
  const certificates = certificatesOf()
  await writeFile(join(userData, 'desktop'), 'a file where the folder goes')
  await expect(certificates.accept(ONE)).rejects.toThrow()
  expect(await certificates.isAccepted(ONE)).toBe(false)
  await rm(join(userData, 'desktop'))
  await certificates.accept(ONE)
  expect(await certificates.isAccepted(ONE)).toBe(true)
})
