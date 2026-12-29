import { BackendError, lifecycleApis, methods, publicError, type LayoutSnapshot, type PublicError, type PluginManagement } from '@openatelier/contracts-backend'
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { element as el, installStyle } from '@openatelier/frontend-ui-base'
import { isClient, LayoutWriter, mountShell, parseLayout, shellStyles } from '@openatelier/frontend-shell'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { pageApi, PageConnection, type PageApi } from './connection.ts'
import { address, restore } from './navigation.ts'
import { quitting } from './quit.ts'
import { official } from './official/frontend.ts'
import { createPluginHost, type Builtin } from '@openatelier/frontend-plugin-kernel'

function explanation(code: PublicError['code']) {
  switch (code) {
    case 'oa:error.conflict': return '画布已在其他窗口改动，当前改动未保存。请先保留本页内容。'
    case 'oa:error.unauthorized': return '登录已过期，请在启动终端按回车重新登录。'
    case 'oa:error.invalid': return '画布数据无效，已停止写入。'
    case 'oa:error.forbidden': return '无法访问当前工作区。'
    case 'oa:error.offline': return '后端服务已断开'
    case 'oa:error.timeout': return '连接超时'
    default: return '工作区暂不可用'
  }
}

/** The settings channel. Its page closes it. */
interface Management { client: PluginManagement; close(): void }

/** Mount the authenticated workspace and its only transport. A restored location is never a send command. */
export function openPage(root: HTMLElement, opening: Promise<BackendConnection>, management: Management, additional: Builtin[] = []) {
  const release = installStyle(shellStyles)
  const connection = new PageConnection()
  let activeApi: PageApi | undefined
  let writer: LayoutWriter | undefined
  let shell: ReturnType<typeof mountShell> | undefined
  let generation = 0
  let closed = false
  let loading = true
  const dots = el('span', 'oa-dots', el('i'), el('i'), el('i'))
  const message = el('span', '', '正在连接…')
  const retry = el('button', 'oa-retry', '重新连接')
  retry.hidden = true
  retry.onclick = () => connection.reconnect()
  const banner = el('div', 'oa-loading', dots, message, retry)
  banner.setAttribute('role', 'status')
  root.append(banner)
  const plugins = createPluginHost(connection, [...official, ...additional])
  const api = pageApi(() => activeApi)
  const exit = quitting({
    async save() {
      try { await writer?.save() } catch (error) {
        // Quitting only says that it failed. The banner says why, as for an automatic save.
        failed(error)
        throw error
      }
    },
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
  function announce(text: string, isWaiting: boolean) {
    banner.className = 'oa-loading'
    banner.hidden = false
    dots.hidden = !isWaiting
    retry.hidden = true
    message.textContent = text
  }

  function failed(error: unknown) {
    if (closed) return
    const code = publicError(error).code
    banner.hidden = false
    dots.hidden = true
    retry.hidden = code === 'oa:error.conflict' || code === 'oa:error.invalid' || code === 'oa:error.forbidden'
    message.textContent = explanation(code)
  }
  function navigate(tab?: TabRecord) {
    if (loading || closed) return
    const url = tab?.target ? address(tab.target) : ''
    const pending = tab?.pendingMessageId
    if (location.search === url && history.state?.['oa:pending'] === pending) return
    history.replaceState(pending ? { 'oa:pending': pending } : null, '', '/' + url)
  }
  function pop() {
    const record = restore(location.search, history.state)
    if (record) shell?.navigate(record)
  }
  function mount(client: BackendConnection, snapshot: LayoutSnapshot, scope: { instanceId: string; workspaceId: string }) {
    const doc = parseLayout(snapshot)
    activeApi = client.plugins
    if (writer && shell) {
      const dirty = writer.dirty
      writer.resume(client.backend, snapshot)
      if (!dirty) shell.restore(doc)
    } else {
      writer = new LayoutWriter(snapshot, client.backend, failed)
      shell = mountShell(root, {
        layout: doc, scope,
        change: next => writer?.enqueue(next), navigate,
        plugins, management: management.client, api, quit: exit.quit,
      })
      loading = false
      pop()
    }
    void plugins.connect(client.plugins, () => failed(new BackendError('oa:error.unavailable')))
    banner.className = 'oa-disconnect'
    banner.hidden = true
  }

  connection.onConnection = (client, failure) => {
    const ticket = ++generation
    if (!client) {
      activeApi = undefined
      plugins.disconnect()
      writer?.suspend()
      if (exit.disconnected()) return
      return failed(new BackendError(failure?.code ?? 'oa:error.offline'))
    }
    const { backend } = client
    return (async () => {
      const bootstrap = await backend[methods.bootstrap]()
      if (ticket !== generation) return
      const [snapshot, catalog] = await Promise.all([
        backend[methods.loadLayout](),
        client.plugins.catalog().catch(() => { throw new BackendError('oa:error.unavailable') }),
      ])
      if (ticket !== generation) return
      if (!bootstrap.workspace) {
        throw new BackendError('oa:error.forbidden')
      }
      plugins.prepare(catalog)
      mount(client, snapshot, { instanceId: bootstrap.instanceId, workspaceId: bootstrap.workspace.id })
    })()
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!writer?.dirty) return
    void writer.flush()
    event.preventDefault()
    event.returnValue = true
  }
  function visibility() {
    if (document.hidden) void writer?.flush()
  }
  window.addEventListener('beforeunload', beforeUnload)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('popstate', pop)
  void connection.open(opening)
  function dismantle() {
    closed = true
    activeApi = undefined
    generation++
    window.removeEventListener('beforeunload', beforeUnload)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('popstate', pop)
    shell?.dispose()
    plugins.dispose()
    writer?.suspend()
    management.close()
  }
  return () => {
    dismantle()
    connection.close()
    banner.remove()
    release()
  }
}
