import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { download } from '@openatelier/plugin-market/host/download'
import { expect, it, onTestFinished } from 'vitest'
import { mayFetch, pageAddress, sourceAddress } from '../src/host/addresses.ts'
import type { Snapshot, TreeFile } from '../src/host/git.ts'
import { serverOf } from '../src/host/registry.ts'
import { unpack } from '../src/host/unpack.ts'
import { registryEntry, scratchFolder } from './shop.ts'

/** A commit made up of paths, which Git itself would refuse to make. */
function commitOf(files: readonly (readonly [string, string, TreeFile['kind']])[]): Snapshot {
  return {
    commit: '0'.repeat(40), files: files.map(([path, , kind], index) => ({ path, kind, oid: String(index) })),
    read: oids => Promise.resolve(new Map([...oids].map(oid => [oid, Buffer.from(files[Number(oid)]?.[1] ?? '')]))),
  }
}

it('writes nothing for a repository whose paths or links lead elsewhere', async () => {
  const root = scratchFolder()
  const refused: readonly (readonly [string, string, TreeFile['kind']])[][] = [
    [['../escape', 'x', 'file']], [['a/../../escape', 'x', 'file']], [['/escape', 'x', 'file']], [['a//b', 'x', 'file']], [['.git/config', 'x', 'file']],
    [['a/.GIT/hooks/x', 'x', 'program']], [['a\\..\\b', 'x', 'file']], [['aux.txt', 'x', 'file']], [['a.', 'x', 'file']],
    [['link', '..', 'link']], [['link', '/etc', 'link']], [['a/link', '../..', 'link']], [['link', '.', 'link']],
    // Through a link of the same name as a directory.
    [['a', '../outside', 'link'], ['a/b', 'x', 'file']], [['Read.me', 'x', 'file'], ['Read.me', 'y', 'file']],
  ]
  for (const [index, files] of refused.entries()) {
    await expect(unpack(commitOf(files), '', join(root, 'in', String(index))), JSON.stringify(files)).rejects.toThrow()
  }
  expect(readdirSync(root).filter(name => name !== 'in')).toEqual([])
  expect(existsSync(join(root, 'in/escape'))).toBe(false)
  await unpack(commitOf([['kit/a/b.md', 'text', 'file'], ['kit/c', 'a/b.md', 'link'], ['kitten', 'no', 'file']]), 'kit', join(root, 'good'))
  expect(readdirSync(join(root, 'good')).sort()).toEqual(['a', 'c'])
  expect([readFileSync(join(root, 'good/c'), 'utf8'), readlinkSync(join(root, 'good/c'))]).toEqual(['text', 'a/b.md'])
  await expect(unpack(commitOf([['kitten', 'x', 'file']]), 'kit', join(root, 'none'))).rejects.toMatchObject({ failure: 'not-found' })
})

it('takes only encrypted addresses, and lets no stranger lead to a computer nearby', () => {
  expect(sourceAddress(' https://github.com/a/b/ ')).toBe('https://github.com/a/b')
  expect(sourceAddress('a/b')).toBe('https://github.com/a/b')
  for (const address of ['http://example.com', 'ssh://git@example.com/x', 'git@example.com:x', 'file:///x', 'ext::sh', 'https://a:b@example.com', '', 'x']) expect(sourceAddress(address), address).toBeUndefined()
  const shared = 'https://github.com/a/b'
  expect(mayFetch('https://gitlab.com/x.git', shared)).toBe(true)
  for (const address of ['https://localhost/x', 'http://127.0.0.1:1/x', 'https://10.0.0.1/x', 'https://[::1]/x', 'https://intranet/x', 'http://example.com/x']) expect(mayFetch(address, shared), address).toBe(false)
  expect(mayFetch('https://intranet/other', 'https://intranet/x')).toBe(true)
  expect(pageAddress('javascript:alert(1)')).toBeUndefined()
  expect(pageAddress('https://github.com/a/b.git')).toBe('https://github.com/a/b')
})

it('follows no redirection from elsewhere to this computer, and none to an address that is not encrypted', async () => {
  let isReached = false
  const server = createServer((request, response) => {
    if (request.url === '/secret') isReached = true
    if (request.url === '/there') response.end('there')
    else response.writeHead(302, { location: request.url === '/near' ? '/there' : 'http://example.com/x' }).end()
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => { server.close() })
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  const options = { limit: 100, stallTimeoutMs: 5000, signal: new AbortController().signal }
  expect(Buffer.from(await download(`${url}/near`, options)).toString()).toBe('there')
  await expect(download(`${url}/away`, options)).rejects.toMatchObject({ code: 'OA_PLUGIN_DOWNLOAD_REFUSED' })
  expect(isReached).toBe(false)
})

it('reads how a server is run and what it asks for', () => {
  const of = (server: object) => serverOf(registryEntry('io.x/one', server))
  const npm = { registryType: 'npm', identifier: '@x/one', version: '2.0.0', transport: { type: 'stdio' } }
  expect(of({ packages: [{ ...npm,
    packageArguments: [
      { type: 'positional', value: 'serve' }, { type: 'named', name: '--port', default: '80' }, { type: 'named', name: '--quiet' },
      { type: 'named', name: '--root', valueHint: 'directory' },
    ],
    environmentVariables: [{ name: 'KEY', isSecret: true, isRequired: true, description: 'A key' }, { name: 'MODE', default: 'fast' }, { name: 'LOG' }],
  }] })).toMatchObject({
    server: { type: 'stdio', command: 'npx', args: ['-y', '@x/one@2.0.0', 'serve', '--port', '80'] }, variables: [{ name: 'MODE', value: 'fast' }],
    needs: [{ name: 'KEY', isSecret: true, isRequired: true, description: 'A key' }, { name: 'LOG', isSecret: false, isRequired: false }],
  })
  // An argument only the user knows makes it one that cannot be used, and the next way to it counts.
  const remotes = [{ type: 'sse', url: 'https://{region}.x.example/sse', variables: { region: { default: 'eu' } } }]
  expect(of({ packages: [{ ...npm, packageArguments: [{ type: 'named', name: '--root', isRequired: true }] }], remotes })?.server).toEqual({ type: 'sse', url: 'https://eu.x.example/sse' })
  expect(of({ packages: [{ registryType: 'pypi', identifier: 'one', version: '3', transport: { type: 'stdio' } }] })?.server).toMatchObject({ command: 'uvx', args: ['one@3'] })
  for (const server of [
    { packages: [{ ...npm, identifier: '--call=touch' }] }, { packages: [], remotes: [{ type: 'streamable-http', url: 'http://x.example' }] },
    { packages: [], remotes: [{ type: 'streamable-http', url: 'https://{tenant}.x.example' }] }, { packages: [{ ...npm, transport: { type: 'streamable-http' } }] },
  ]) expect(of(server), JSON.stringify(server)).toBeUndefined()
})
