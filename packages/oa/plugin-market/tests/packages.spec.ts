/** What is read of a package and of a list, and who signed them. */
import { expect, it, vi } from 'vitest'
import { fitsThisApi } from '../src/host/api-version.ts'
import { isFetchable } from '../src/host/download.ts'
import { offeredRelease, readList } from '../src/host/list-file.ts'
import { installCommands, readDrawing, readManifest } from '../src/host/manifest.ts'
import { readPackage } from '../src/host/package-file.ts'
import { isPublicKey, isSignedBy } from '../src/host/signature.ts'
import { DRAWING, entryOf, manifestOf, packageFile, signatureOver, signingKey } from './packages.ts'

it('reads a plugin out of its package file, with the drawing of its icon', async () => {
  const read = await readPackage(packageFile({ name: 'notes', plugin: { icon: { glyph: './icon.svg', color: 'apricot' } }, files: { 'icon.svg': DRAWING } }))
  expect(read?.manifest).toMatchObject({ name: 'notes', version: '1.0.0' })
  expect(read?.icon).toEqual({ glyph: { paths: ['M5 4h14v10l-5 6H5z', 'M14 20v-6h5'], isFilled: false }, color: 'apricot' })
})

it('takes no package without the plugin field, and nothing that is no archive', async () => {
  expect(await readPackage(Buffer.from('not a package'))).toBeUndefined()
  const { openatelier: _field, ...plain } = manifestOf({ name: 'plain' })
  expect(readManifest(JSON.stringify(plain))).toBeUndefined()
  expect(readManifest('{')).toBeUndefined()
})

it.each(['../escape', 'Upper', '@scope', 'a/b/c', ''])('refuses the package name %j, which becomes part of paths', (name) => {
  expect(readManifest(JSON.stringify(manifestOf({ name })))).toBeUndefined()
})

it('names the commands an installation runs, and no others', () => {
  const manifest = readManifest(JSON.stringify(manifestOf({ name: 'notes', scripts: { test: 'vitest', postinstall: 'node setup.js' } })))
  expect(manifest === undefined ? undefined : installCommands(manifest)).toEqual(['node setup.js'])
})

it.each([
  ['a script', '<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>'],
  ['a link', '<svg viewBox="0 0 24 24"><a href="https://example.com"><path d="M0 0h1"/></a></svg>'],
  ['another size', '<svg viewBox="0 0 16 16"><path d="M0 0h1"/></svg>'],
  ['a path that is no path', '<svg viewBox="0 0 24 24"><path d="url(#x)"/></svg>'],
  ['no drawing', '<svg viewBox="0 0 24 24"></svg>'],
])('takes no drawing with %s', (_what, source) => {
  expect(readDrawing(source)).toBeUndefined()
})

it('trusts only the exact bytes one of its keys signed', () => {
  const { privateKey, publicKey } = signingKey()
  const signature = signatureOver('a list', privateKey)
  const signs = (content: string, text: string, keys: readonly string[]): boolean => isSignedBy(Buffer.from(content), text, keys)
  expect(signs('a list', signature, [signingKey().publicKey, publicKey])).toBe(true)
  expect(signs('a lisT', signature, [publicKey])).toBe(false)
  expect(signs('a list', signature, [signingKey().publicKey])).toBe(false)
  expect(signs('a list', signature, [])).toBe(false)
  expect(signs('a list', '{"format":1,"signature":"AAAA"}', [publicKey])).toBe(false)
  expect(signs('a list', 'nonsense', [publicKey])).toBe(false)
  expect(isPublicKey(publicKey)).toBe(true)
  expect(isPublicKey('AAAA')).toBe(false)
})

it('leaves out the entries of a list it cannot read and keeps the others', () => {
  const release = { version: '1.0.0', size: 1, sha256: 'a'.repeat(64), url: 'https://example.com/a.tgz', api: '^1.0' }
  const plugins = [entryOf('good', [release]), entryOf('good', [release]), entryOf('plain-http', [{ ...release, url: 'http://example.com/a.tgz' }]), { id: 'half' }]
  const skipped = vi.fn()
  const list = readList(JSON.stringify({ format: 1, sequence: 3, name: 'A list', plugins }), skipped)
  expect(list?.plugins.map(({ id }) => id)).toEqual(['good'])
  expect(skipped).toHaveBeenCalledTimes(3)
  expect(readList(JSON.stringify({ format: 2, sequence: 3, name: 'A list', plugins }), skipped)).toBeUndefined()
})

it('offers the newest version that works with this application', () => {
  const release = (version: string, api: string) => ({ version, api, size: 1, sha256: 'a'.repeat(64), url: 'https://example.com/a.tgz' })
  const offeredOf = (...releases: readonly unknown[]): string | undefined => {
    const [plugin] = readList(JSON.stringify({ format: 1, sequence: 1, name: 'A list', plugins: [entryOf('notes', releases)] }), () => {})?.plugins ?? []
    return plugin === undefined ? undefined : offeredRelease(plugin)?.version
  }
  expect(offeredOf(release('3.0.0', '^2.0'), release('2.0.0', '^1.0'), release('1.0.0', '^1.0'))).toBe('2.0.0')
  expect(offeredOf(release('3.0.0', '^2.0'))).toBeUndefined()
  expect(fitsThisApi('nonsense')).toBe(false)
})

it.each([
  ['https://example.com/index.json', true], ['http://127.0.0.1:8080/index.json', true], ['http://example.com/index.json', false],
  ['file:///etc/passwd', false], ['nonsense', false],
])('may fetch %s: %s', (address, isAllowed) => {
  expect(isFetchable(address)).toBe(isAllowed)
})
