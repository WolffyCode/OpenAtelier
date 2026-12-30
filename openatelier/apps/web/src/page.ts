import {
  BackendError, lifecycleApis, remoteError, PluginFeed, type PreferencesFeed,
  type LayoutFeed, type LayoutView, type RemoteError, type PluginManagement,
} from '@openatelier/contracts-backend'
import type { DesktopUpdateControls } from '@openatelier/contracts-plugin'
import { LastView, LayoutRecords, PreferenceRecords, type BackendConnection } from '@openatelier/frontend-backend-client'
import { element as el, installStyle, toast } from '@openatelier/frontend-ui-base'
import { followReplacement, isClient, mountShell, shellStyles, type ChatServices } from '@openatelier/frontend-shell'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { pageApi, PageConnection, refreshPage, watchProviders, type PageApi } from './connection.ts'
import { address, restore } from './navigation.ts'
import { quitting } from './quit.ts'
import { official } from './official/frontend.ts'
import { createPluginHost, type Builtin } from '@openatelier/frontend-plugin-kernel'

/** The backend names the file that it cannot use. */
const isStorage = ({ message }: RemoteError) => message.includes('canvas.json') || message.includes('oa-root.json')

function explanation(failure: RemoteError) {
  if (isStorage(failure)) return failure.message + '改动还在，终端还在跑。'
  switch (failure.code) {
    case 'oa:error.unauthorized':
      return isClient()
        ? '登录已过期，请先复制未保存的内容，再双击打开 OpenAtelier。'
        : '登录已过期，请在同一浏览器重新打开 OpenAtelier，再回到本页点“重新连接”。'
    case 'oa:error.invalid': return '画布数据无效，已停止写入。'
    case 'oa:error.forbidden': return '访问被拒绝，请检查工作区权限后重新打开 OpenAtelier。'
    case 'oa:error.rejected': return '连接被拒绝，请重新打开 OpenAtelier。'
    case 'oa:error.disconnected':
    case 'oa:error.offline': return '后端服务已断开'
    case 'oa:error.timeout': return '连接超时'
    default: return '工作区暂不可用'
  }
}

/** Reloading, going back and restoring a browser tab all return to a page. Every other way here follows a link. */
function isReturning() {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  return entry?.type === 'reload' || entry?.type === 'back_forward'
}

/** The settings channel. Its page closes it. */
interface Management { client: PluginManagement; close(): void }

/** Mount the authenticated workspace and its only transport. A restored location is never a send command. */
export function openPage(root: HTMLElement, opening: Promise<BackendConnection>, management: Management, additional: Builtin[] = []) {
  const release = installStyle(shellStyles)
  const connection = new PageConnection()
  const build = document.querySelector<HTMLMetaElement>('meta[name=oa-build]')?.content
  let newer: BackendConnection | undefined
  const follow = followReplacement(failed, () => shell?.canvasName)
  let activeApi: PageApi | undefined
  let stopProviders: (() => void) | undefined
  const records = new LayoutRecords(receive, unsaved)
  const lastView = new LastView()
  /** Every window folds the settings its own way, and a new one starts with the last. Kept with what the window shows. */
  let foldedSettings: string[] = []
  const remember = (view: LayoutView) => lastView.remember({ ...view, foldedSettings })
  let active: BackendConnection | undefined
  let preferences: PreferencesFeed | undefined
  const readers = new Set<PluginFeed<PreferencesFeed>>()
  const choices = new PreferenceRecords(value => {
    preferences = value
    for (const reader of readers) reader.push(value)
  }, () => toast('上次的选择没存上，请稍后再试'))
  const chat: ChatServices = {
    current() {
      if (!active) throw new BackendError('oa:error.offline')
      return active
    },
    save: () => records.save(),
    readPreferences() {
      const reader = new PluginFeed<PreferencesFeed>(() => { readers.delete(reader) }, 'feed')
      readers.add(reader)
      if (preferences) reader.push(preferences)
      return reader
    },
    async editPreferences(edit) {
      if (!active) throw new BackendError('oa:error.offline')
      choices.edit([edit])
      await choices.save()
    },
  }
  let feed: LayoutFeed | undefined
  let shell: ReturnType<typeof mountShell> | undefined
  let generation = 0
  let closed = false
  let loading = true
  const dots = el('span', 'oa-dots', el('i'), el('i'), el('i'))
  const message = el('span', '', '正在连接…')
  const retry = el('button', 'oa-retry', '重新连接')
  retry.hidden = true
  retry.onclick = async () => {
    if (!newer) return connection.reconnect()
    retry.disabled = true
    try { await reload() } catch {
      toast('没有刷新：后台没连上，或有改动还没存上')
      retry.disabled = false
    }
  }
  const banner = el('div', 'oa-loading', dots, message, retry)
  banner.setAttribute('role', 'status')
  root.append(banner)
  const api = pageApi(() => activeApi)
  /** Quit, refresh, and the next upgrade wait for the same write receipts. */
  async function store() {
    await lastView.flush()
    try { await Promise.all([records.save(), ...(choices.dirty ? [choices.save()] : [])]) } catch (error) {
      failed(error)
      throw error
    }
  }
  async function reload() {
    const client = newer ?? active
    if (!client) throw new BackendError('oa:error.offline')
    await store()
    if (client.ended.aborted || records.dirty || choices.dirty) throw new BackendError('oa:error.offline')
    location.reload()
  }
  const exit = quitting({
    save: store,
    request: () => api.invoke(lifecycleApis.quit.id, {}),
    leave() {
      dismantle()
      announce('正在退出…', true)
    },
    done() {
      connection.close()
      announce('已经退出，可以关掉这个页面了', false)
      // The client recognizes this address and quits itself. Its window is the page to close.
      if (isClient()) location.href = 'openatelier://quit'
    },
  })
  const updates = (window as Window & { oaDesktop?: { updates?: DesktopUpdateControls } }).oaDesktop?.updates
  const plugins = createPluginHost(connection, [...official({
    management: management.client, connection, quit: exit.quit, reload, updates,
    folded: {
      read: () => foldedSettings,
      write(ids) {
        foldedSettings = [...ids]
        if (shell) remember(shell.view())
      },
    },
    failed: id => plugins.failed(id), retry: id => plugins.retry(id), cards: id => shell?.cards(id) ?? 0,
  }), ...additional])
  function announce(text: string, isWaiting: boolean) {
    banner.className = 'oa-loading'
    banner.hidden = false
    dots.hidden = !isWaiting
    retry.hidden = true
    message.textContent = text
  }

  function failed(error: unknown, canvas?: string) {
    if (closed) return
    if (newer) {
      if (canvas !== undefined) toast(`『${canvas}』的改动没保存上`)
      return
    }
    const failure = remoteError(error)
    const { code } = failure
    banner.hidden = false
    dots.hidden = true
    retry.hidden = !isStorage(failure) && (code === 'oa:error.invalid' || code === 'oa:error.forbidden')
    message.textContent = canvas !== undefined ? `『${canvas}』的改动没保存上`
      : connection.retrying ? '连接已断开，正在重新连接…' : explanation(failure)
  }
  /** An edit the backend cannot take is already undone here. The rest go on being saved. */
  function unsaved(error: unknown, isUndone = false) {
    if (!isUndone) return failed(error)
    const { code, message } = remoteError(error)
    switch (code) {
      case 'oa:error.receipt-expired': return toast(message)
      case 'oa:error.overflow': return toast('画布内容超过存档大小上限，未应用这次更改。')
      default: toast('这次更改无效，已经撤掉。')
    }
  }
  function receive(next: LayoutFeed) {
    feed = next
    shell?.receive(next)
  }
  function navigate(tab?: TabRecord) {
    if (loading || closed) return
    const url = tab?.target ? address(tab) : ''
    if (location.search === url) return
    history.replaceState(null, '', '/' + url)
  }
  function visit(isLink: boolean) {
    const record = restore(location.search)
    if (record) shell?.navigate(record, isLink)
  }
  const pop = () => visit(false)
  function mount(client: BackendConnection, view: LayoutView | null) {
    if (client !== active) {
      stopProviders?.()
      stopProviders = watchProviders(client, plugins.providers)
    }
    active = client
    activeApi = client.plugins
    if (!shell) {
      foldedSettings = view?.foldedSettings ?? []
      shell = mountShell(root, {
        feed: feed!, view,
        edit: edits => records.edit(edits),
        save: () => records.save(),
        remember, navigate,
        plugins, chat,
      })
      loading = false
      visit(!isReturning())
    }
    lastView.resume(client.backend)
    void plugins.connect(client.plugins, () => failed(new BackendError('oa:error.unavailable')))
    banner.className = 'oa-disconnect'
    banner.hidden = true
  }

  connection.onConnection = (client, failure) => {
    const ticket = ++generation
    if (!client) {
      newer = undefined
      retry.textContent = '重新连接'
      retry.disabled = false
      stopProviders?.()
      active = undefined
      choices.suspend()
      activeApi = undefined
      plugins.disconnect()
      records.suspend()
      lastView.suspend()
      if (exit.disconnected()) return
      return failed(failure ?? new BackendError('oa:error.offline'))
    }
    const { backend } = client
    if (!isClient() && build !== client.build) {
      // Keep the old editor and its outstanding writes. No new layout, models or plugin code enter this page.
      newer = client
      records.forReload(backend)
      choices.forReload(backend)
      lastView.resume(backend)
      banner.className = 'oa-disconnect'
      banner.hidden = false
      dots.hidden = true
      message.textContent = refreshPage
      retry.textContent = '刷新网页'
      retry.hidden = false
      if (client.updateApi) void follow(client, [{ id: client.updateApi }], { save: store })
      return Promise.resolve('reload' as const)
    }
    return (async () => {
      const [catalog, view] = await Promise.all([client.plugins.catalog(), shell ? null : lastView.read(backend)])
      if (ticket !== generation) return
      // Tabs that arrive with the records must find the plugins that draw them.
      plugins.prepare(catalog)
      void choices.resume(backend).catch(error => {
        if (ticket !== generation) return
        for (const reader of readers) reader.end(error)
        toast('上次的选择没读出来')
      })
      await records.resume(backend)
      if (ticket !== generation) return
      mount(client, view)
      void follow(client, catalog.apis, records)
    })()
  }
  /** Send what waits for its batch. A failure is reported as for any other edit. */
  function flush() {
    if (choices.dirty) void choices.save().catch(() => {})
    if (records.dirty) records.save().catch(() => {})
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    void lastView.flush()
    if (!records.dirty && !choices.dirty) return
    flush()
    event.preventDefault()
    event.returnValue = true
  }
  function visibility() {
    if (!document.hidden) return connection.wake()
    flush()
    void lastView.flush()
  }
  const wake = () => connection.wake()
  window.addEventListener('online', wake)
  window.addEventListener('focus', wake)
  window.addEventListener('beforeunload', beforeUnload)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('popstate', pop)
  void connection.open(opening)
  function dismantle() {
    closed = true
    stopProviders?.()
    active = undefined
    choices.suspend()
    for (const reader of readers) reader.end()
    activeApi = undefined
    generation++
    window.removeEventListener('online', wake)
    window.removeEventListener('focus', wake)
    window.removeEventListener('beforeunload', beforeUnload)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('popstate', pop)
    shell?.dispose()
    plugins.dispose()
    records.suspend()
    lastView.suspend()
    management.close()
  }
  return () => {
    dismantle()
    connection.close()
    banner.remove()
    release()
  }
}
