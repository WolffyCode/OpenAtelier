/** Packages, lists and keys made up for the tests, and a server that hands them out. */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { c as createArchive } from 'tar'
import { onTestFinished } from 'vitest'
import { sha256 } from '../src/host/signature.ts'

/** A drawing the reader accepts. */
export const DRAWING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M5 4h14v10l-5 6H5z"/><path d="M14 20v-6h5"/></svg>'

/** @returns a folder that goes when the test ends. */
export function scratchFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'oa-plugin-market-')))
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }) })
  return folder
}

/** What a made-up package says and holds. */
export interface PackageParts {
  readonly name: string
  readonly version?: string
  readonly plugin?: Readonly<Record<string, unknown>>
  readonly scripts?: Readonly<Record<string, string>>
  readonly files?: Readonly<Record<string, string>>
}

/** @param parts - what differs from a plain plugin. @returns its package.json. */
export function manifestOf({ name, version = '1.0.0', plugin, scripts }: PackageParts): Record<string, unknown> {
  return {
    name, version, ...scripts === undefined ? {} : { scripts }, dsh: { bundle: { patch: './cordis.patch.yml' } },
    openatelier: { api: '^1.0', title: name, description: 'Something', category: 'cards', ...plugin },
  }
}

/** @param parts - the package. @returns the bytes of its file. */
export function packageFile(parts: PackageParts): Buffer {
  const folder = scratchFolder()
  for (const [path, content] of Object.entries({ 'package.json': JSON.stringify(manifestOf(parts)), ...parts.files })) {
    const file = join(folder, 'package', path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  createArchive({ gzip: true, file: join(folder, 'made.tgz'), cwd: folder, sync: true, portable: true }, ['package'])
  return readFileSync(join(folder, 'made.tgz'))
}

/** @returns a key to sign with and its public half as the deployment gives it. */
export function signingKey(): { readonly privateKey: KeyObject; readonly publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url').toString('base64') }
}

/** @param content - what is signed. @param key - with what. @returns the content of the signature file. */
export function signatureOver(content: Uint8Array | string, key: KeyObject): string {
  return JSON.stringify({ format: 1, signature: sign(null, Buffer.from(content), key).toString('base64') })
}

/** A server whose files can change; one that is not there answers 404, and a server that is down breaks every connection. */
export interface FileServer {
  readonly address: string
  readonly files: Map<string, Uint8Array | string>
  isDown: boolean
}

/** @returns a server on this computer, closed when the test ends. */
export async function fileServer(): Promise<FileServer> {
  const files = new Map<string, Uint8Array | string>()
  const server = createServer((request, response) => {
    const content = files.get((request.url ?? '').slice(1))
    if (served.isDown) request.socket.destroy()
    else if (content === undefined) response.writeHead(404).end()
    else response.end(content)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => new Promise((resolve) => { server.close(() => { resolve() }) }))
  const served: FileServer = { address: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`, files, isDown: false }
  return served
}

/**
 * Hand out a package.
 * @param server - who does.
 * @param parts - the package.
 * @param content - what is handed out in its place.
 * @returns its entry in a list.
 */
export function releaseOf(
  server: FileServer, parts: PackageParts, content = packageFile(parts),
): Record<string, unknown> {
  const { name, version = '1.0.0' } = parts
  const file = `${name}-${version}.tgz`.replace('/', '_')
  server.files.set(file, content)
  return { version, size: content.length, sha256: sha256(content), url: server.address + file, api: '^1.0', notes: [`What ${version} changed`] }
}

/** @param id - the plugin. @param releases - its versions, newest first. @returns its entry in a list. */
export function entryOf(id: string, releases: readonly unknown[], more: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { id, title: id, description: 'Something', category: 'cards', releases, ...more }
}

/** Hand out a list. @param server - who does. @param file - its name. @param list - the list. @param key - signs it. */
export function publish(
  server: FileServer, file: string, list: { readonly sequence: number; readonly plugins: readonly unknown[] }, key?: KeyObject,
): void {
  const content = JSON.stringify({ format: 1, name: 'A list', ...list })
  server.files.set(file, content)
  if (key !== undefined) server.files.set(`${file}.sig`, signatureOver(content, key))
}
