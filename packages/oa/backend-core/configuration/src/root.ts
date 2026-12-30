import { randomUUID } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { privateFile } from '@openatelier/backend-core-records'
import { BackendError } from '@openatelier/contracts-backend'

export class DataRootError extends BackendError {}

function readChannel(): 'alpha' | 'beta' {
  const { oaChannel } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  if (oaChannel !== 'alpha' && oaChannel !== 'beta') throw new DataRootError('oa:error.invalid', '软件渠道无效。')
  return oaChannel
}

export const channel = readChannel()
const marker = { formatVersion: 2, channel, createdBy: 'OpenAtelier v3' }

function location() {
  const { OA_DATA_ROOT, NODE_TEST_CONTEXT, NODE_ENV, VITEST } = process.env
  if (OA_DATA_ROOT === undefined) {
    if (NODE_TEST_CONTEXT || NODE_ENV === 'test' || VITEST) {
      throw new DataRootError('oa:error.invalid', '测试必须设置独立的 OA_DATA_ROOT。')
    }
    return join(homedir(), '.oa', channel === 'beta' ? 'v3-beta' : 'alpha')
  }
  if (!isAbsolute(OA_DATA_ROOT)) throw new DataRootError('oa:error.invalid', 'OA_DATA_ROOT 必须是绝对路径：' + OA_DATA_ROOT)
  return resolve(OA_DATA_ROOT)
}

function refuse(root: string, reason: string): never {
  throw new DataRootError('oa:error.forbidden', `${root}：${reason}。请用 OA_DATA_ROOT 指向空目录或本渠道的数据目录。`)
}

// A sibling keeps the unclaimed root empty. A hard link publishes all bytes at once without replacing a winner.
function publishMarker(root: string, path: string) {
  const temporary = mkdtempSync(join(dirname(root), '.oa-root-'))
  try {
    const file = join(temporary, 'oa-root.json')
    writeFileSync(file, JSON.stringify({ ...marker, hostId: randomUUID() }) + '\n', { flag: 'wx', mode: 0o600 })
    if (readdirSync(root).length) return
    try { linkSync(file, path) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}

function claim(root: string) {
  const path = join(root, 'oa-root.json')
  let stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) {
    if (!readdirSync(root).length) publishMarker(root, path)
    // A concurrent launch may have populated the directory before the listing or won the link race.
    stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) refuse(root, '非空目录缺少 oa-root.json')
  }
}

function readMarker(root: string): { hostId: string; canvasCreated?: true } {
  const path = join(root, 'oa-root.json')
  const stat = lstatSync(path)
  if (!stat.isFile()) refuse(root, 'oa-root.json 不是普通文件')
  let stored
  try { stored = JSON.parse(readFileSync(path, 'utf8')) } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    refuse(root, 'oa-root.json 已损坏')
  }
  if (stored?.formatVersion !== marker.formatVersion) refuse(root, '数据格式版本不匹配，需要版本 2')
  if (stored.channel !== marker.channel) refuse(root, '渠道不匹配，需要 ' + channel)
  if (typeof stored.hostId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(stored.hostId)) {
    refuse(root, 'oa-root.json 缺少有效的主机编号')
  }
  if (stored.canvasCreated !== undefined && stored.canvasCreated !== true) refuse(root, '画布建档记号无效')
  return stored
}

/** @returns The persistent host identity, independent of any server process or address. */
export function readHostId(root: string): string {
  return readMarker(root).hostId
}

/** @returns Whether a missing canvas must be treated as lost data. */
export function canvasCreated(root: string): boolean {
  return readMarker(root).canvasCreated === true
}

/** Publish only after the canvas was durably created or successfully validated under the data-root lease. */
export function markCanvasCreated(root: string): void {
  const marker = readMarker(root)
  if (marker.canvasCreated) return
  privateFile(root, 'oa-root.json', 65536).write(JSON.stringify({ ...marker, canvasCreated: true }) + '\n')
}

/** Run deployment-specific isolation checks before claiming an empty directory. */
export function openDataRoot(check?: (root: string, configured: string) => void): string {
  const path = location()
  if (path === sep || path.split(sep).includes('.paseo')) refuse(path, '不是私有数据目录')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  const root = realpathSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || root.split(sep).includes('.paseo')) {
    refuse(path, '数据目录须为本人独用，权限为 0700')
  }
  check?.(root, path)
  claim(root)
  readHostId(root)
  return root
}
