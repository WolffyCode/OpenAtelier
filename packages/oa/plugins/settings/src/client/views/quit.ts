import { lifecycleApis, type Interrupted, type TerminalInfo } from '@openatelier/contracts-backend'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import { confirm, toast } from '@openatelier/frontend-ui-base'
import { settingButton, settingGroup, settingLine } from './parts.ts'

export interface QuitHost {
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

/** @returns What the user is asked before everything stops, or nothing when nothing would. */
export function quitQuestion({ terminals, conversations }: Interrupted) {
  const unknown = conversations ? '' : '正在跑的对话也会停。'
  const lines = [
    ...terminals.map(terminal => '终端　' + terminalLine(terminal)),
    ...(conversations ?? []).map(({ title }) => '对话　' + (title || '新对话')),
  ]
  if (!lines.length) return unknown
  const counts = [
    ...terminals.length ? [`${terminals.length} 个终端`] : [],
    ...conversations?.length ? [`${conversations.length} 段对话`] : [],
  ]
  return [`还有 ${counts.join('、')}在跑，退出后会一起结束：`, '', ...lines, ...unknown ? ['', unknown] : []].join('\n')
}

async function ask({ api, quit }: QuitHost) {
  const interrupted = await api.invoke(lifecycleApis.interrupted.id, {}) as unknown as Interrupted
  const body = quitQuestion(interrupted)
  const isAccepted = !body || await confirm({ title: '退出 OpenAtelier？', body, accept: '结束并退出', danger: true })
  if (isAccepted) await quit()
}

/** Quit the application, after naming what would stop. Resolves when the user declined, or was told that it did not work. */
export async function askToQuit(host: QuitHost) {
  try { await ask(host) } catch { toast('没有退出成功') }
}

/** Let a button quit the application. */
export function quits(button: HTMLButtonElement, host: QuitHost) {
  button.onclick = async () => {
    button.disabled = true
    await askToQuit(host)
    button.disabled = false
  }
}

/** The row that quits, for where the about page is not there to offer it. */
export function mountQuit(root: HTMLElement, host: QuitHost) {
  const button = settingButton('退出…')
  quits(button, host)
  const group = settingGroup(settingLine({ name: '退出 OpenAtelier', description: '只关网页不算退出，后台照跑', control: [button] }))
  root.append(group)
  return { dispose: () => group.remove() }
}
