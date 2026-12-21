/**
 * The Host half for the browser half's suites, over real folders and a folder for a trash. The two halves are checked by
 * TypeScript apart, so its types are declared beside it.
 */
import { noClipboard } from '../../src/host/clipboard.ts'
import { FileChanges } from '../../src/host/file-changes.ts'
import { folderTrash } from '../../src/host/trash.ts'

export function hostChanges(trash) {
  return new FileChanges({
    moveToTrash: folderTrash(trash), putOnClipboard: noClipboard, protectedFolders: [], report: () => {},
  })
}
