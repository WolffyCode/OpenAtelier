/**
 * What a picked path leads to. `workspaceFiles` reads no file through a link, so the picker asks for the file itself.
 * @module
 */
import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import type { FileTarget } from '../types.ts'

/**
 * Follow a path to its file.
 * @param path - an absolute path.
 * @returns the file; undefined when the path leads to something else.
 * @throws what the filesystem threw: the file is gone, or closed to the application.
 */
export async function fileTargetOf(path: string): Promise<FileTarget | undefined> {
  const target = await realpath(path)
  const info = await stat(target)
  if (!info.isFile()) return undefined
  await access(target, constants.R_OK)
  return { path: target, size: info.size }
}
