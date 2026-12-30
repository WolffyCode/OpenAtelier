/** Asks for the application once, hands its login address to the window over IPC, and leaves. */
import { pathToFileURL } from 'node:url'
import { lstatSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [root, override, choice] = process.argv.slice(2)
let config = override

class WorkspaceError extends Error {}

function prepareWorkspace(workspacePath) {
  try {
    mkdirSync(workspacePath, { recursive: true, mode: 0o700 })
    const folder = lstatSync(workspacePath)
    if (folder.isSymbolicLink()) throw new WorkspaceError('默认工作区不能是符号链接：' + workspacePath)
    if (!folder.isDirectory() || folder.uid !== process.getuid()) {
      throw new WorkspaceError('默认工作区必须是本人的目录：' + workspacePath)
    }
  } catch (error) {
    if (error instanceof WorkspaceError) throw error
    throw new WorkspaceError('无法创建或访问默认工作区，请检查目录和权限：' + workspacePath)
  }
}

// Resolve the default workspace on the computer running the application, never on the build machine.
async function localSettings() {
  const workspacePath = join(homedir(), 'OpenAtelier v3 Beta')
  prepareWorkspace(workspacePath)
  const load = file => import(pathToFileURL(join(root, 'packages/oa/backend-core', file)).href)
  const { openDataRoot } = await load('configuration/lib/root.js')
  const { privateFile } = await load('records/lib/index.js')
  const data = openDataRoot()
  const name = 'desktop.json'
  config = join(data, name)
  const settings = privateFile(data, name, 65536)
  if (settings.read() === undefined) settings.write(JSON.stringify({ workspacePath }) + '\n')
}

function finish(message, exitCode) {
  process.send(message, () => process.exit(exitCode))
}

try {
  const { openApplication } = await import(pathToFileURL(join(root, 'openatelier/apps/web/lib/application.js')).href)
  let url
  if (!config) await localSettings()
  const opened = await openApplication(config, (address) => { url = address }, choice === '--allow-unresponsive')
  finish({ type: 'ready', url, dataRoot: opened.root }, 0)
} catch (error) {
  // A background process that failed for a known reason reports it as a code inside a general message.
  const inner = /oa:error\.[a-z-]+/.exec(error.message)?.[0]
  const isGeneral = error.code === 'oa:launch.failed' && inner
  const code = isGeneral ? inner : error.code ?? inner ?? 'unknown'
  // The guard's other messages are written for the owner.
  const message = code.startsWith('oa:launch.') ? error.message : undefined
  const detail = error instanceof WorkspaceError || error.constructor.name === 'DataRootError' ? error.message : undefined
  finish({ type: 'failed', code, message, detail, config }, 1)
}
