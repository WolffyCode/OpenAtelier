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

async function open(replies, answers, startUpdates = () => ({ installing: () => false }), env = {}) {
  const windows = []
  const requests = []
  const dialogs = []
  const exits = []
  const idle = () => {}
  const app = Object.assign(new EventEmitter(), {
    setActivationPolicy: idle, isReady: () => true, whenReady: async () => {}, commandLine: { appendSwitch: idle },
    getName: () => 'OpenAtelier', getPath: () => '/unused', requestSingleInstanceLock: () => true,
    exit: code => exits.push(code), hidden: false,
    isHidden() { return this.hidden }, show() { this.hidden = false },
  })
  class Window extends EventEmitter {
    constructor({ show }) {
      super()
      this.visible = show
      this.shows = 0
      this.id = windows.push(this)
      this.webContents = Object.assign(new EventEmitter(), {
        session: { setPermissionRequestHandler: idle }, setWindowOpenHandler: idle,
        getURL: () => this.url, loadURL: url => this.loadURL(url), executeJavaScript: async () => true,
      })
    }
    isMinimized() { return this.minimized ?? false }
    isDestroyed() { return this.destroyed ?? false }
    isVisible() { return this.visible }
    isFocused() { return this.focused ?? false }
    close() { this.emit('close'); this.webContents.emit('will-prevent-unload', {}) }
    restore() { this.minimized = false }
    getBounds() { return { x: this.x ?? 0, y: 0, width: 1440, height: 900 } }
    center() { this.x = 0 }
    show() { this.shows++; this.visible = true; this.emit('show') }
    focus() { this.focused = true; this.emit('focus') }
    async loadURL(url) { this.url = url }
  }
  const modules = {
    electron: {
      app, BrowserWindow: Window, screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1280, height: 800 } }] },
      nativeTheme: {}, powerMonitor: new EventEmitter(),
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
    require: name => modules[name], process: { env, resourcesPath: '/unused', umask: idle, on: idle },
    __dirname: '/unused', URL, setImmediate, setTimeout: callback => callback(), setInterval: idle,
  })
  await tick()
  await tick()
  return { app, windows, exits, dialogs, requests, async secondInstance() {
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

function replaced(events) {
  return () => ({ installing: () => false, afterUpdate: true, tracking: () => true,
    trace: (name, state) => events.push({ name, state }) })
}

test('automatic relaunch presents the main window before the backend and observes its actual document', async () => {
  const events = []
  const client = await open([ready], [], replaced(events))
  const [win] = client.windows
  assert.ok(win.visible && win.focused)
  assert.equal(win.shows, 1)
  assert.ok(events.findIndex(e => e.name === 'window-show') < events.findIndex(e => e.name === 'backend-ready'))
  win.emit('ready-to-show')
  assert.equal(win.shows, 1)
  win.webContents.emit('did-finish-load')
  await tick()
  assert.deepEqual({ ...events.at(-1).state }, { windowId: 1, visible: true, focused: true, hidden: false, minimized: false, onScreen: true })
  assert.equal(events.at(-1).name, 'page-ready')
})

for (const event of ['hide', 'minimize', 'close']) {
  test(event + ' suppresses pending automatic presentation until explicitly reopened', async () => {
    const events = []
    const client = await open([ready, ready], [], replaced(events))
    const [win] = client.windows
    win.visible = win.focused = false
    win.x = 4000
    win.minimized = event === 'minimize'
    client.app.hidden = event === 'hide'
    win.emit(event)
    if (event === 'close') {
      win.destroyed = true
      win.emit('closed')
    }
    win.emit('ready-to-show')
    assert.equal(win.shows, 1)
    assert.equal(client.windows.length, 1)
    win.webContents.executeJavaScript = async () => 'ready'
    await client.activate()
    if (event === 'close') {
      assert.equal(client.windows.length, 2)
      assert.ok(client.windows[1].visible)
    } else {
      assert.equal(client.windows.length, 1)
      assert.ok(win.visible && win.focused && !client.app.hidden && !win.minimized)
      assert.equal(win.x, 0)
      assert.equal(events.at(-1).name, 'page-active')
    }
  })
}

test('the hidden client never becomes visible even on a second launch', async () => {
  const client = await open([ready, ready], [], replaced([]), { OA_CLIENT_HIDDEN: '1' })
  const [win] = client.windows
  win.emit('ready-to-show')
  await client.secondInstance()
  assert.equal(win.shows, 0)
  assert.equal(win.visible, false)
})

test('a blocked update quit releases the closing window when native exit times out', async () => {
  let installing = false
  let timeout
  const client = await open([ready], [], desktop => {
    timeout = () => { desktop.exitFailed(); installing = false }
    return { installing: () => installing }
  })
  const [win] = client.windows
  win.webContents.executeJavaScript = async () => 'ready'
  installing = true
  win.close()
  await client.activate()
  assert.equal(win.shows, 0)
  timeout()
  await client.secondInstance()
  assert.equal(win.shows, 1)
  assert.equal(client.windows.length, 1)
})

test('a hidden main window stays hidden on first paint even while the application itself is visible', async () => {
  const client = await open([ready], [], replaced([]))
  const [win] = client.windows
  win.visible = false
  win.emit('hide')
  win.emit('ready-to-show')
  assert.equal(win.visible, false)
  assert.equal(win.shows, 1)
})

test('a user opening a hidden application with no remaining window restores one visible window', async () => {
  const client = await open([ready, ready], [], replaced([]))
  client.windows[0].emit('closed')
  client.app.hidden = true
  await client.secondInstance()
  assert.equal(client.windows.length, 2)
  assert.equal(client.app.hidden, false)
  assert.ok(client.windows[1].visible && client.windows[1].focused)
})
