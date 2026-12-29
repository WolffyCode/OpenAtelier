import { lifecycleApis, type Interrupted, type TerminalInfo } from '@openatelier/contracts-backend'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import { confirm, element as el, toast } from '@openatelier/frontend-ui-base'

interface GeneralHost {
  api: Pick<Business, 'invoke'>
  quit(): Promise<void>
}

/** A running command and its tab. A tab named after the command alone is told apart by its directory. */
function terminalLine({ program, title, cwd }: TerminalInfo) {
  const command = program?.split('\n', 1)[0]
  if (!command) return title
  const name = title === command ? cwd.split('/').at(-1) || cwd : title
  return command + ' · ' + name
}

/** @returns What the user is asked before everything stops. */
export function quitQuestion({ terminals }: Interrupted) {
  const conversations = '正在跑的对话也会停。'
  if (!terminals.length) return conversations
  const lines = terminals.map(terminal => '终端　' + terminalLine(terminal))
  return [`还有 ${terminals.length} 个终端在跑，退出后会一起结束：`, '', ...lines, '', conversations].join('\n')
}

/** The settings of the application as a whole. */
export function mountGeneral(root: HTMLElement, { api, quit }: GeneralHost) {
  const button = el('button', 'oa-setting-action', '退出…')
  button.type = 'button'
  async function ask() {
    const interrupted = await api.invoke(lifecycleApis.interrupted.id, {}) as unknown as Interrupted
    const isAccepted = await confirm({ title: '退出 OpenAtelier？', body: quitQuestion(interrupted), accept: '结束并退出', danger: true })
    if (isAccepted) await quit()
  }
  button.onclick = () => {
    button.disabled = true
    void ask().catch(() => toast('没有退出成功')).finally(() => { button.disabled = false })
  }
  const group = el('section', 'oa-setting-group', el('div', 'oa-setting',
    el('div', 'oa-setting-copy', el('div', 'oa-setting-title', '退出 OpenAtelier'),
      el('div', 'oa-setting-description', '只关网页不算退出，后台照跑')),
    el('div', 'oa-setting-control', button)))
  root.append(group)
  return { dispose: () => group.remove() }
}
