// Entry of the two disposable applications only. LaunchServices provides no test environment on relaunch.
const { app, autoUpdater } = require('electron')
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
const { root } = require('./drill.json')

process.umask(0o077)
Object.assign(process.env, {
  OA_DATA_ROOT: join(root, 'data'),
  OA_CLIENT_CONFIG: join(root, 'local.json'),
  OA_CLIENT_USER_DATA: join(root, 'profile'),
  OA_CLIENT_HIDDEN: '1',
  HOME: join(root, 'home'),
  SHELL: '/bin/zsh',
  PATH: join(root, 'bin') + ':/usr/bin:/bin:/usr/sbin:/sbin',
})
app.setPath('sessionData', process.env.OA_CLIENT_USER_DATA)
app.commandLine.appendSwitch('use-mock-keychain')
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
app.commandLine.appendSwitch('remote-debugging-port', '0')
function record(event) {
  const row = { event, pid: process.pid, version: app.getVersion(), executable: process.execPath }
  appendFileSync(join(root, 'app.jsonl'), JSON.stringify(row) + '\n')
}
record('started')
autoUpdater.on('before-quit-for-update', () => record('install'))
autoUpdater.on('error', () => record('native-error'))
app.on('will-quit', () => record('leaving'))
require('./main.cjs')
