import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/main.cjs', import.meta.url), 'utf8')
const require = createRequire(import.meta.url)
const ready = { type: 'ready', url: 'http://127.0.0.1:1234/' }
const timedOut = { type: 'failed', code: 'oa:launch.unresponsive',
  message: '后台没有回应，先不换新版。等一会儿再试一次；一直这样，可以仍然换新版，还没存的改动可能会丢，终端不受影响。' }
const refused = { type: 'failed', code: 'oa:launch.unsaved', message: '有一个客户端窗口的改动没存上，先不换新版。到那个窗口存好，再试一次。' }

async function open(replies, answers, startUpdates = () => ({ installing: () => false })) {
  const windows = []
  const requests = []
  const dialogs = []
  const exits = []
  const idle = () => {}
  const app = Object.assign(new EventEmitter(), {
    isReady: () => true, whenReady: async () => {}, commandLine: { appendSwitch: idle },
    getName: () => 'OpenAtelier', getPath: () => '/unused', requestSingleInstanceLock: () => true,
    exit: code => exits.push(code),
  })
  class Window extends EventEmitter {
    constructor() {
      super()
      windows.push(this)
      this.webContents = Object.assign(new EventEmitter(), {
        session: { setPermissionRequestHandler: idle }, setWindowOpenHandler: idle,
        getURL: () => this.url, loadURL: url => this.loadURL(url), executeJavaScript: async () => true,
      })
    }
    isMinimized() { return false }
    focus() {}
    async loadURL(url) { this.url = url }
  }
  const modules = {
    electron: {
      app, BrowserWindow: Window, nativeTheme: {}, powerMonitor: new EventEmitter(),
      Menu: { setApplicationMenu: idle, buildFromTemplate: idle },
      session: { fromPartition: () => ({ getUserAgent: () => '', setUserAgent: idle }) },
      dialog: { showMessageBoxSync(options) {
        dialogs.push(options)
        const choice = answers.shift()
        return typeof choice === 'number' ? choice : options[choice]
      } },
    },
    './startup-dialog.cjs': require('../src/startup-dialog.cjs'),
    './updates.cjs': { startUpdates },
    'node:fs': { mkdirSync: idle, openSync: () => 1, closeSync: idle },
    'node:path': require('node:path'),
    'node:child_process': { spawn(_node, args) {
      requests.push(args.includes('--allow-unresponsive'))
      const child = new EventEmitter()
      const reply = replies.shift()
      assert.ok(reply)
      setImmediate(() => child.emit('message', reply))
      return child
    } },
  }
  runInNewContext(source, {
    require: name => modules[name], process: { env: {}, resourcesPath: '/unused', umask: idle, on: idle },
    __dirname: '/unused', URL, setImmediate, setInterval: idle,
  })
  await tick()
  await tick()
  return { windows, exits, dialogs, requests, async secondInstance() {
    app.emit('second-instance')
    await tick()
  }, async activate() {
    app.emit('activate')
    await tick()
    await tick()
  } }
}

test('Escape after reopening a closed window leaves no window stuck on the launch screen', async () => {
  const client = await open([ready, refused], ['cancelId'])
  client.windows[0].emit('closed')
  await client.activate()
  assert.equal(client.windows.length, 2)
  assert.deepEqual(client.exits, [0])
})

test('Escape leaves an existing window and its page open', async () => {
  const client = await open([ready, refused], ['cancelId'])
  await client.activate()
  assert.equal(client.windows[0].url, ready.url)
  assert.deepEqual(client.exits, [])
})

test('Return retries the launch and shows the resulting page in the same window', async () => {
  const client = await open([refused, ready], ['defaultId'])
  await tick()
  await tick()
  assert.equal(client.windows.length, 1)
  assert.equal(client.windows[0].url, ready.url)
  assert.deepEqual(client.exits, [])
})

test('only an explicit third choice on a backend timeout grants one new request', async () => {
  const client = await open([timedOut, refused, ready], [2, 'defaultId'])
  await tick()
  await tick()
  await tick()
  await tick()
  assert.deepEqual(client.requests, [false, true, false])
  const [timeout, unsaved] = client.dialogs
  assert.deepEqual([...timeout.buttons], ['再试一次', '先不换', '仍然换新版'])
  assert.equal(timeout.defaultId, 0)
  assert.equal(timeout.cancelId, 1)
  assert.equal(timeout.detail, timedOut.message)
  assert.equal(unsaved.detail, refused.message)
  assert.deepEqual([...unsaved.buttons], ['再试一次', '先不换'])
  assert.equal(client.windows[0].url, ready.url)
})

test('Return retries normally and Escape declines even if the backend does not respond', async () => {
  const client = await open([timedOut, timedOut], ['defaultId', 'cancelId'])
  await tick()
  await tick()
  assert.deepEqual(client.requests, [false, false])
  assert.deepEqual(client.exits, [0])
})

test('a second launch during native replacement exits without ever opening a page or backend', async () => {
  const client = await open([], [], () => null)
  await client.activate()
  await client.secondInstance()
  assert.deepEqual(client.exits, [0])
  assert.deepEqual(client.windows, [])
  assert.deepEqual(client.requests, [])
})

test('activation and a second instance cannot reopen a window being handed to the installer', async () => {
  let installing = false
  const client = await open([ready], [], () => ({ installing: () => installing }))
  installing = true
  client.windows[0].emit('closed')
  await client.activate()
  await client.secondInstance()
  assert.equal(client.windows.length, 1)
  assert.equal(client.requests.length, 1)
})
