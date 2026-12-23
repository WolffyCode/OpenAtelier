/** What is told of a refused certificate: its maker's words as harmless text, and whether it is the host's own. */
import type { Certificate } from 'electron'
import { generate } from 'selfsigned'
import { expect, it, onTestFinished, vi } from 'vitest'
import { refusalOf } from '../src/browser-refusals.ts'

const { cert: pem } = generate([{ name: 'commonName', value: 'dev.example' }], {
  keySize: 2048, days: 30, algorithm: 'sha256',
  extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'dev.example' }, { type: 7, ip: '127.0.0.1' }, { type: 7, ip: '::1' }] }],
})

function certificate(changes: Partial<Certificate> = {}): Certificate {
  const name = { commonName: 'dev.example', organizations: [], organizationUnits: [], locality: '', state: '', country: '' }
  return {
    data: pem, fingerprint: `sha256/${Buffer.from([0, 171, 255]).toString('base64')}`, subject: name, subjectName: 'dev.example',
    issuer: name, issuerName: 'dev.example', serialNumber: '1', validStart: 10, validExpiry: 20, ...changes,
  } as Certificate
}

const refused = (host: string) => ({ url: `https://${host}/`, host, error: 'ERR_CERT_AUTHORITY_INVALID', isStrictHost: false, canAccept: true })

it('tells of a certificate, each time under another name', () => {
  const first = refusalOf(refused('dev.example'), certificate())
  expect(first).toMatchObject({ ...refused('dev.example'), certificate: {
    issuedTo: 'dev.example', issuedBy: 'dev.example', validFrom: 10_000, validUntil: 20_000, sha256: '00:AB:FF', firstHostName: 'dev.example', isForHost: true, pem,
  } })
  expect(refusalOf(refused('dev.example'), certificate()).id).not.toBe(first.id)
})

it.each([['127.0.0.1', true], ['[::1]', true], ['127.0.0.2', false], ['other.example', false]])(
  'tells whether the certificate is made out to %s', (host, isForHost) => {
    expect(refusalOf(refused(host), certificate()).certificate.isForHost).toBe(isForHost)
  })

it('leaves nothing in a name that hides or turns around what stands beside it, nor a name without an end', () => {
  const subject = { ...certificate().subject, commonName: `\u202Emoc.knab\u0000\n\u200B${'a'.repeat(500)}` }
  const { issuedTo } = refusalOf(refused('dev.example'), certificate({ subject })).certificate
  expect(issuedTo).toBe(`moc.knab${'a'.repeat(192)}`)
})

it('names a certificate without a common name by what Electron calls it, and one it cannot read as nobody\'s', () => {
  const report = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  const subject = { ...certificate().subject, commonName: '' }
  const told = refusalOf(refused('dev.example'), certificate({ subject, subjectName: 'by another name', data: 'nothing' })).certificate
  expect(told).toMatchObject({ issuedTo: 'by another name', firstHostName: undefined, isForHost: false })
})
