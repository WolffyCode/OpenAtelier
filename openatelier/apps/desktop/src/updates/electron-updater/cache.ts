import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { AppUpdater, ResolvedUpdateFileInfo, UpdateDownloadedEvent, UpdateFileInfo, UpdateInfo } from 'electron-updater'
import type { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper.js'
import { archiveName } from './address.mjs'

// electron-updater 6.8.9 exposes no cache-only download. Re-enter MacUpdater after the
// transfer, where it serves a verified archive to the native updater on confirmation.
interface MacCache {
  getOrCreateDownloadHelper(): Promise<DownloadedUpdateHelper>
  updateDownloaded(file: ResolvedUpdateFileInfo, event: UpdateDownloadedEvent): Promise<void>
}

function unsafeCache(): never {
  throw Object.assign(new Error('desktop update: unsafe update cache path'), { code: 'EACCES' })
}

/** Check the paths before either restoration or an explicit transfer. The library also reuses cache hits on manual downloads. */
export async function cachedArchive(updater: AppUpdater, entry: UpdateFileInfo) {
  if (!entry.sha512) return
  const helper = await (updater as object as MacCache).getOrCreateDownloadHelper()
  const pending = helper.cacheDirForPendingUpdate
  const name = basename(new URL(entry.url).pathname)
  const archive = join(pending, name)
  const metadata = join(pending, 'update-info.json')
  try {
    if (!(await lstat(helper.cacheDir)).isDirectory() || !(await lstat(pending)).isDirectory()) unsafeCache()
    const record = await lstat(metadata)
    if (!record.isFile() || record.nlink !== 1 || record.size > 4096) unsafeCache()
    const cached = JSON.parse(await readFile(metadata, 'utf8'))
    if (cached?.sha512 !== entry.sha512) return
    if (cached.fileName !== name) unsafeCache()
    const stat = await lstat(archive)
    if (!stat.isFile() || stat.nlink !== 1) unsafeCache()
    if (stat.size === entry.size && stat.size) return archive
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && 'code' in error && error.code === 'ENOENT')) return
    throw error
  }
}

async function verifiedArchive(archive: string, sha512: string, signal: AbortSignal) {
  const handle = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const hash = createHash('sha512')
    for await (const chunk of handle.createReadStream({ autoClose: false, signal })) hash.update(chunk)
    return hash.digest('base64') === sha512
  } finally { await handle.close() }
}

/** Restore only the ZIP named by the current feed. A cache miss must never start a transfer. */
export async function restoreCachedUpdate(updater: AppUpdater, info: UpdateInfo, verifying: () => void, signal: AbortSignal) {
  const entry = info.files?.[0]
  if (!entry?.sha512 || info.files.length !== 1 || !entry.size) return false
  const file = { url: new URL(entry.url), info: entry }
  if (basename(file.url.pathname) !== archiveName(info.version)) return false
  const mac = updater as object as MacCache
  const archive = await cachedArchive(updater, entry).catch(() => undefined)
  if (!archive || signal.aborted) return false
  verifying()
  const valid = await verifiedArchive(archive, entry.sha512, signal).catch(() => false)
  if (!valid || signal.aborted) return false
  let ready = false
  const received = (event: UpdateDownloadedEvent) => {
    if (event.version === info.version && event.downloadedFile === archive) ready = true
  }
  updater.on('update-downloaded', received)
  try {
    await mac.updateDownloaded(file, { ...info, downloadedFile: archive })
    if (!ready) throw new Error('desktop update: cached package preparation did not report readiness')
    return true
  } finally { updater.off('update-downloaded', received) }
}
