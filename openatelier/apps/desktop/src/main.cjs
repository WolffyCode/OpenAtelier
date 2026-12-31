/** OpenAtelier desktop client: one window over the unmodified v3 web build. The guard keeps the backend and the terminals, so they outlive it. */
const { app, BrowserWindow, Menu, dialog, nativeTheme, powerMonitor, screen, session, shell } = require('electron')
const { spawn, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { showStartupFailure, startupDetail } = require('./startup-dialog.cjs')

const LOGIN_REFRESH_MS = 6 * 60 * 60 * 1000
const LOGIN_CHECK_MS = 10 * 60 * 1000
const SAVE_RETRY_MS = 300
const SAVE_RETRIES = 8
const CLIENT_NAME = 'OpenAtelierClient'
// The page goes here once the owner has quit the application in its settings and everything has stopped.
const QUIT_URL = 'openatelier://quit'
const HIDDEN = process.env.OA_CLIENT_HIDDEN === '1'
const resources = process.resourcesPath
// The application copies this Node with itself, so what is installed on the computer does not matter.
const NODE = path.join(resources, 'server', 'node')
const configPath = process.env.OA_CLIENT_CONFIG
const product = app.getName()
const START_ERRORS = {
  'oa:error.conflict': '后台无法取得数据目录的使用权。不要删除占用文件。',
  'oa:error.forbidden': '无法使用数据目录或读取启动配置，请检查文件权限、目录位置和存档版本。',
  'oa:error.invalid': '启动配置无效，请检查配置文件的格式和默认工作区路径。',
}
/** Titles for a start that failed after a change of version. Anything else means that nothing could be opened. */
const FAILED_TITLES = {
  'oa:launch.kept': '新版没起来',
  'oa:launch.unsaved': '还没换成新版',
  'oa:launch.unresponsive': '还没换成新版',
}
const LOADING = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#26282c;color:#9da0a8;font:13px -apple-system">正在启动后台…</body>')

// The page reserves room for the traffic lights but leaves dragging the window to its host.
const WINDOW_CSS = '.oa-bar-topRow{-webkit-app-region:drag}.oa-bar-topRow>*>*{-webkit-app-region:no-drag}'

app.commandLine.appendSwitch('disable-features', 'DeferRendererTasksAfterInput')
process.umask(0o077)
nativeTheme.themeSource = 'dark'
if (process.env.OA_CLIENT_USER_DATA) app.setPath('userData', process.env.OA_CLIENT_USER_DATA)
if (HIDDEN) app.setActivationPolicy('accessory')

let dataRoot
let updates
let origin
let win
let lastLogin = 0
let closing = false
let saveTries = 0
let quitting = false
let opening
/** The address the window is about to show. */
let nextUrl

function logFile() {
  const dir = path.join(app.getPath('userData'), 'logs')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return path.join(dir, 'server.log')
}

/** The running guard keeps its own log. */
function startLog() {
  if (!dataRoot) return logFile()
  const guardLog = path.join(dataRoot, 'logs', 'guard.log')
  return fs.existsSync(guardLog) ? guardLog : logFile()
}

/** Start the application or find it running. @returns A login address, good for one use within a minute. */
function askForPage(allowUnresponsive = false) {
  return new Promise((resolve, reject) => {
    const log = fs.openSync(logFile(), 'w', 0o600)
    const root = path.join(resources, 'server')
    // A process of its own: the guard starts others with the program it runs in, which here would be this window again.
    const args = [path.join(__dirname, 'server-entry.mjs'), root, configPath ?? '']
    if (allowUnresponsive) args.push('--allow-unresponsive')
    const starter = spawn(NODE, args, {
      cwd: root, stdio: ['ignore', log, log, 'ipc'], env: process.env,
    })
    fs.closeSync(log)
    starter.on('message', (message) => {
      if (message.type === 'ready') {
        dataRoot = message.dataRoot
        return resolve(message.url)
      }
      const reason = message.detail ?? message.message ?? START_ERRORS[message.code] ?? '后台没能启动（' + message.code + '）。'
      const showPath = message.config && ['oa:error.invalid', 'oa:error.forbidden'].includes(message.code)
      const text = showPath ? reason + '\n配置文件：' + message.config : reason
      reject(Object.assign(new Error(text), { code: message.code, title: FAILED_TITLES[message.code] }))
    })
    starter.on('error', error => reject(new Error('包里的 Node 起不来：' + error.message)))
    starter.on('exit', () => reject(new Error('后台没能启动。')))
  })
}

function failed({ code, message: reason, title = `${product} 打不开` }) {
  if (leaving()) return
  updates?.trace?.('startup-error')
  const detail = startupDetail(code, reason, () => {
    const file = logFile()
    fs.appendFileSync(file, reason + '\n', { mode: 0o600 })
    return file
  })
  if (HIDDEN) {
    console.error('failed', title, detail)
    app.exit(1)
    return
  }
  const answer = showStartupFailure(detail, title, code, options => dialog.showMessageBoxSync(options))
  if (answer === 'retry' || answer === 'proceed') {
    // The current open attempt clears its shared promise in finally.
    setImmediate(() => { if (win && !quitting) openPage(answer === 'proceed') })
    return
  }
  if (answer === 'keep' && win && origin) {
    const url = win.webContents.getURL()
    if (url && new URL(url).origin === origin) return
  }
  quitting = true
  app.exit(answer === 'keep' ? 0 : 1)
}

const leaving = () => quitting || updates?.installing()

async function loadPage(allowUnresponsive) {
  const url = await askForPage(allowUnresponsive)
  if (!win || leaving()) return
  updates.trace?.('backend-ready')
  origin = new URL(url).origin
  lastLogin = Date.now()
  nextUrl = url
  goToNext()
}

/** An address on the backend that is already open differs only after its #, which alone does not load the page again. */
function goToNext() {
  if (!win || !nextUrl) return
  const { webContents } = win
  if (webContents.getURL() === nextUrl) webContents.reload()
  else webContents.loadURL(nextUrl).catch(() => {}) // The page replaces its own launch document, which reports an aborted load.
}

/** Clicking twice asks once. */
function openPage(allowUnresponsive = false) {
  if (leaving()) return
  opening ??= loadPage(allowUnresponsive).catch(failed).finally(() => { opening = undefined })
}

function intersectsDisplay(target) {
  const bounds = target.getBounds()
  return screen.getAllDisplays().some(({ workArea: display }) =>
    bounds.x < display.x + display.width && display.x < bounds.x + bounds.width &&
    bounds.y < display.y + display.height && display.y < bounds.y + bounds.height)
}

function observeWindow(target, event) {
  if (!updates?.trace || !updates.tracking()) return
  if (target.isDestroyed()) return updates.trace(event, { windowId: target.id })
  const onScreen = intersectsDisplay(target)
  const state = { windowId: target.id, visible: target.isVisible(), focused: target.isFocused(),
    hidden: app.isHidden(), minimized: target.isMinimized(), onScreen }
  updates.trace(event, state)
}

/** Only an explicit open or the first window after replacement may request focus. */
function present(target) {
  if (HIDDEN || leaving() || closing || win !== target || target.isDestroyed()) return
  if (app.isHidden()) app.show()
  if (target.isMinimized()) target.restore()
  if (!intersectsDisplay(target)) target.center()
  target.show()
  target.focus()
}

const PAGE_READY = "!!document.querySelector('.stage') && document.querySelector('.oa-disconnect')?.hidden === true"

/** Bring the window forward. A page that lost its backend gets a new address. */
async function showWindow() {
  if (!updates || leaving() || closing) return
  if (!win || win.isDestroyed()) return createWindow(false, true)
  const target = win
  present(target)
  const state = await target.webContents.executeJavaScript(
    "(" + PAGE_READY + ") ? 'ready' : !!document.querySelector('.oa-disconnect:not([hidden])')").catch(() => true)
  if (target !== win || target.isDestroyed() || closing || leaving()) return
  if (state === 'ready') observeWindow(target, 'page-active')
  else if (state) openPage()
}

const isBackendUp = () => fetch(origin, { redirect: 'manual' }).then(() => true, () => false)

/** The gateway session lasts 12 hours. Renew the shared cookie without reloading the owner's page. */
async function renewLogin() {
  if (!origin || !win || leaving() || Date.now() - lastLogin < LOGIN_REFRESH_MS) return
  // Asking for an address would start again what the owner has quit.
  if (!await isBackendUp() || !win || leaving()) return
  lastLogin = Date.now()
  const url = await askForPage().catch(() => undefined)
  if (!url || !win || leaving()) return
  const helper = new BrowserWindow({ show: false, webPreferences: { session: win.webContents.session, sandbox: true } })
  const { cookies } = win.webContents.session
  const release = () => { cookies.off('changed', onCookie); if (!helper.isDestroyed()) helper.destroy() }
  function onCookie(_event, cookie, _cause, removed) {
    if (removed || !cookie.name.startsWith('oa_session_')) return
    release()
    win?.webContents.executeJavaScript(
      "document.querySelector('.oa-disconnect:not([hidden]) .oa-retry:not([hidden])')?.click()").catch(() => {})
  }
  cookies.on('changed', onCookie)
  setTimeout(release, 20_000)
  helper.loadURL(url).catch(() => {}) // Destroying the helper aborts its load on purpose.
}

/** The page uses the client's shortcuts when it finds this name. A window keeps the name its session had when it was made. */
function clientSession() {
  const shared = session.fromPartition('oa-v3')
  const agent = shared.getUserAgent()
  if (!agent.includes(CLIENT_NAME)) shared.setUserAgent(agent + ' ' + CLIENT_NAME)
  return shared
}

function loginProxy() {
  const root = path.join(resources, 'server')
  const child = fork(path.join(__dirname, 'proxy.mjs'), [root], {
    cwd: root, execPath: NODE, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], timeout: 32_000,
  })
  return new Promise((resolve, reject) => {
    child.once('message', resolve)
    child.once('error', () => reject(new Error('Proxy settings unavailable')))
    child.once('exit', () => reject(new Error('Proxy settings unavailable')))
  })
}

function createWindow(afterUpdate = false, explicit = false) {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 720, minHeight: 480, show: !HIDDEN && !afterUpdate, title: product,
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 15, y: 13 }, backgroundColor: '#26282c', paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), session: clientSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  const target = win
  const { webContents } = target
  let autoShow = (afterUpdate || explicit) && !HIDDEN
  const stopShow = () => { autoShow = false }
  observeWindow(target, 'window-created')
  for (const name of ['show', 'hide', 'focus', 'minimize', 'restore', 'close']) {
    target.on(name, () => {
      if (name === 'hide' || name === 'minimize' || name === 'close') stopShow()
      observeWindow(target, 'window-' + name)
    })
  }
  target.once('ready-to-show', () => {
    if (autoShow && !app.isHidden() && !target.isMinimized() && !target.isVisible()) present(target)
    stopShow()
    observeWindow(target, 'window-ready')
  })
  if (afterUpdate) {
    webContents.on('did-finish-load', () => {
      const url = webContents.getURL()
      if (!origin || !url || new URL(url).origin !== origin) return
      void webContents.executeJavaScript(`new Promise(resolve => {
        const observer = new MutationObserver(check)
        const timeout = setTimeout(() => finish(false), 120000)
        function finish(value) { observer.disconnect(); clearTimeout(timeout); resolve(value) }
        function check() { if (${PAGE_READY}) finish(true) }
        observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] })
        check()
      })`).then(ready => {
        if (target === win && !target.isDestroyed() && !leaving()) observeWindow(target, ready ? 'page-ready' : 'page-timeout')
      }).catch(() => {}) // Navigation or closing destroys the old document.
    })
  }
  webContents.session.setPermissionRequestHandler((_contents, permission, reply) =>
    reply(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission)))
  webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  webContents.on('will-navigate', (event, url) => {
    if (url === QUIT_URL) {
      event.preventDefault()
      app.quit()
      return
    }
    if (origin && new URL(url).origin === origin) return
    event.preventDefault()
    openOutside(url)
  })
  const markFullscreen = () => void webContents.executeJavaScript(
    'document.documentElement.toggleAttribute("data-fullscreen",' + !!win?.isFullScreen() + ')').catch(() => {})
  webContents.on('dom-ready', () => { void webContents.insertCSS(WINDOW_CSS); markFullscreen() })
  win.on('enter-full-screen', markFullscreen)
  win.on('leave-full-screen', markFullscreen)
  win.on('page-title-updated', event => event.preventDefault())
  win.on('close', () => { closing = true })
  webContents.on('did-navigate', () => { nextUrl = undefined; saveTries = 0 })
  webContents.on('did-navigate-in-page', (_event, url) => { if (url === nextUrl) goToNext() })
  webContents.on('will-prevent-unload', (event) => {
    // The page blocks unloading while its last canvas change is still being written.
    const again = closing ? () => { if (closing && target === win) target.close() } : nextUrl && goToNext
    if (!again) return
    if (saveTries++ < SAVE_RETRIES) { setTimeout(again, SAVE_RETRY_MS); return }
    if (updates?.installing()) return
    const [detail, stay, leave] = closing ? ['现在关掉会丢掉这些改动。', '先不关', '仍然关闭'] : ['现在重新打开页面会丢掉这些改动。', '先留在这一页', '重新打开']
    const choice = HIDDEN ? 1 : dialog.showMessageBoxSync(win, { type: 'warning', message: '画布最后的改动还没存上',
      detail, buttons: [stay, leave], defaultId: 0, cancelId: 0 })
    saveTries = 0
    if (choice === 1) event.preventDefault()
    else {
      closing = quitting = false
      nextUrl = undefined
    }
  })
  win.on('closed', () => {
    updates.trace?.('window-closed', { windowId: target.id })
    if (target !== win) return
    win = undefined
    origin = undefined
    nextUrl = undefined
    closing = false
    saveTries = 0
    if (quitting) app.quit()
  })
  void win.loadURL(LOADING)
  if (autoShow) {
    present(target)
    if (afterUpdate && autoShow && !app.isHidden() && !target.isFocused()) app.focus({ steal: true })
  }
  openPage()
}

function openOutside(url) {
  if (/^https?:/.test(url)) void shell.openExternal(url)
}

function menu() {
  const separator = { type: 'separator' }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: product, submenu: [
      { role: 'about', label: `关于 ${product}` }, separator,
      { role: 'hide', label: '隐藏' }, { role: 'hideOthers', label: '隐藏其他' }, { role: 'unhide', label: '全部显示' }, separator,
      { role: 'quit', label: `退出 ${product}` },
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, separator,
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '拷贝' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
    ] },
    { label: '窗口', submenu: [
      { role: 'minimize', label: '最小化' }, { role: 'togglefullscreen', label: '全屏' }, separator,
      { label: '重新载入界面', click: () => win?.webContents.reload() },
      { label: '开发者工具', accelerator: 'Alt+Command+I', click: () => win?.webContents.toggleDevTools() },
      { label: '打开日志', click: () => void shell.openPath(startLog()) },
    ] },
  ]))
}

if (!app.requestSingleInstanceLock()) app.exit(0)
app.on('second-instance', () => void showWindow())
app.on('activate', () => { if (app.isReady() && !quitting) void showWindow() })
app.on('window-all-closed', () => {})
app.on('before-quit', (event) => {
  if (updates?.installing()) return
  // The window first waits for the last change to the canvas to be stored, then quits again without it.
  quitting = true
  if (!win) return
  event.preventDefault()
  win.close()
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.quit())
app.whenReady().then(() => {
  updates = require('./updates.cjs').startUpdates({
    window: () => win, origin: () => origin, loginProxy,
    exitFailed() {
      closing = false
      saveTries = 0
    },
    log: message => fs.appendFileSync(logFile(), message + '\n', { mode: 0o600 }),
  })
  if (!updates) {
    quitting = true
    app.exit(0)
    return
  }
  menu()
  createWindow(updates.afterUpdate)
  setInterval(() => void renewLogin(), LOGIN_CHECK_MS)
  powerMonitor.on('resume', () => void renewLogin())
})
