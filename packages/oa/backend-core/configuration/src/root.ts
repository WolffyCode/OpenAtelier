import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'

export class DataRootError extends BackendError {}

const marker = { formatVersion: 2, channel: 'alpha', createdBy: 'OpenAtelier v3' }

function location() {
  const { OA_DATA_ROOT, NODE_TEST_CONTEXT, NODE_ENV, VITEST } = process.env
  if (OA_DATA_ROOT === undefined) {
    if (NODE_TEST_CONTEXT || NODE_ENV === 'test' || VITEST) {
      throw new DataRootError('oa:error.invalid', '测试必须设置独立的 OA_DATA_ROOT。')
    }
    return join(homedir(), '.oa', marker.channel)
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
    writeFileSync(file, JSON.stringify(marker) + '\n', { flag: 'wx', mode: 0o600 })
    if (readdirSync(root).length) return
    try { linkSync(file, path) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}

function verify(root: string) {
  const path = join(root, 'oa-root.json')
  let stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) {
    if (!readdirSync(root).length) publishMarker(root, path)
    // A concurrent launch may have populated the directory before the listing or won the link race.
    stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) refuse(root, '非空目录缺少 oa-root.json')
  }
  if (!stat.isFile()) refuse(root, 'oa-root.json 不是普通文件')
  let stored
  try { stored = JSON.parse(readFileSync(path, 'utf8')) } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    refuse(root, 'oa-root.json 已损坏')
  }
  if (stored?.formatVersion !== marker.formatVersion) refuse(root, '数据格式版本不匹配，需要版本 2')
  if (stored.channel !== marker.channel) refuse(root, '渠道不匹配，需要 alpha')
}

/** Run deployment-specific isolation checks before claiming an empty directory. */
export function openDataRoot(check?: (root: string) => void): string {
  const path = location()
  if (path === sep || path.split(sep).includes('.paseo')) refuse(path, '不是私有数据目录')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  const root = realpathSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || root.split(sep).includes('.paseo')) {
    refuse(path, '数据目录须为本人独用，权限为 0700')
  }
  check?.(root)
  verify(root)
  return root
}
