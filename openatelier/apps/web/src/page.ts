import { BackendError, methods, publicError, type LayoutSnapshot, type PublicError } from '@openatelier/contracts-backend'
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { element as el, installStyle } from '@openatelier/frontend-ui-base'
import { LayoutWriter, mountShell, parseLayout, shellStyles } from '@openatelier/frontend-shell'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { PageConnection } from './connection.ts'
import { address, restore } from './navigation.ts'
import { chatTile, childLink } from '@openatelier/plugin-chat/views'
import { Sessions } from './sessions.ts'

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

/** Mount the authenticated workspace and its only transport. A restored location is never a send command. */
export function openPage(root: HTMLElement, opening: Promise<BackendConnection>) {
  const release = installStyle(shellStyles)
  const connection = new PageConnection()
  let session: BackendConnection | undefined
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
  const chats = new Sessions(connection, {
    patch: (ids, patch) => shell?.patch(ids, patch),
    status: (ids, title, status) => shell?.status(ids, title, status),
  })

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
  function mount(client: BackendConnection, snapshot: LayoutSnapshot) {
    const doc = parseLayout(snapshot)
    const { instanceId, workspaceId } = snapshot
    if (writer && shell) {
      const dirty = writer.dirty
      writer.resume(client.backend, snapshot)
      if (!dirty) shell.restore(doc)
    } else {
      writer = new LayoutWriter(snapshot, client.backend, failed)
      shell = mountShell(root, {
        layout: doc, scope: { instanceId, workspaceId },
        change: next => writer?.enqueue(next), navigate,
        chat: {
          mount: (body, tab, events) => chats.mount(body, tab, events),
          tiles: [chatTile],
          links: tab => tab.kind === chatTile.kind ? [childLink] : [],
          openChild: (parent, child) => chats.openChild(parent, child),
          reconcile: tabs => chats.reconcile(tabs),
          history: () => session?.backend[methods.history]() ?? Promise.reject(new BackendError('oa:error.offline')),
        },
      })
      loading = false
      pop()
    }
    banner.className = 'oa-disconnect'
    banner.hidden = true
  }

  connection.onConnection = (client, failure) => {
    const ticket = ++generation
    session = client
    if (!client) {
      writer?.suspend()
      return failed(new BackendError(failure?.code ?? 'oa:error.offline'))
    }
    const { backend } = client
    void (async () => {
      const bootstrap = await backend[methods.bootstrap]()
      if (ticket !== generation) return
      const snapshot = await backend[methods.loadLayout]()
      if (ticket !== generation) return
      if (snapshot.instanceId !== bootstrap.instanceId || snapshot.workspaceId !== bootstrap.workspace?.id) {
        throw new BackendError('oa:error.forbidden')
      }
      mount(client, snapshot)
    })().catch(error => { if (ticket === generation) failed(error) })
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
  return () => {
    closed = true
    generation++
    window.removeEventListener('beforeunload', beforeUnload)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('popstate', pop)
    shell?.dispose()
    chats.dispose()
    writer?.suspend()
    connection.close()
    banner.remove()
    release()
  }
}
