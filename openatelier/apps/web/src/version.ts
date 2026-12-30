import { lstatSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../../../', import.meta.url)
const manifest = fileURLToPath(new URL('release.json', root))

function read(file: string, name: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) throw new Error(name + ' 不存在')
  if (!stat.isFile()) throw new Error(name + ' 不是普通文件')
  const content = readFileSync(file, 'utf8')
  try {
    return { data: JSON.parse(content), content }
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(name + ' 格式错误')
    throw error
  }
}

function valid(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]+$/.test(value) && value !== '.' && value !== '..'
}

function identify() {
  // A Mac bundle has its own server directory even if its release manifest is missing.
  const directory = fileURLToPath(root)
  let packaged = directory.endsWith('/Contents/Resources/server/') || process.execPath === directory + 'node'
  try {
    // Standalone distributions carry the same manifest outside a Mac bundle.
    if (!packaged) packaged = !!lstatSync(manifest, { throwIfNoEntry: false })
    if (packaged) {
      const { data, content } = read(manifest, 'release.json')
      const { version, build } = data ?? {}
      if (!valid(version) || !valid(build)) throw new Error('release.json 的 version 或 build 无效')
      return {
        current: { source: 'package', version, build } as const,
        installed: { file: manifest, content }, version: `${version}+${build}`,
      }
    }
    const { data } = read(fileURLToPath(new URL('../package.json', import.meta.url)), 'package.json')
    const version = data?.version
    if (!valid(version)) throw new Error('package.json 的 version 无效')
    return { current: { source: 'source', version, build: null } as const, version }
  } catch (error) {
    // The guard can distinguish installations by directory even when no release can be compared.
    const { dev, ino } = lstatSync(directory, { bigint: true })
    const source = packaged ? 'package' : 'source'
    const identity = `${dev}:${ino}`
    return {
      current: { source, version: null, build: null } as const,
      installed: packaged ? { directory, identity } : undefined,
      version: `unknown:${source}:${identity}`,
      versionError: error instanceof Error ? error.message : '版本文件读取失败',
    }
  }
}

/** Only current is public. The guard's identity and installation check stay on this host. */
export const { current, installed, version, versionError } = identify()
