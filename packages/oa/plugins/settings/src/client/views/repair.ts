import type { PluginRecord } from '@openatelier/contracts-plugin'
import type { Surfaces, ViewFailure } from '@openatelier/frontend-plugin-kernel'
import { toast } from '@openatelier/frontend-ui-base'
import type { Repairs } from '../model/repairs.ts'
import { settingButton, settingGroup, settingLine } from './parts.ts'

export interface RepairHost {
  repairs: Repairs
  surfaces: Pick<Surfaces, 'retry'>
}

/** One plugin that failed, with the button that brings it back. */
export function mountRepair(root: HTMLElement, record: PluginRecord, { repairs, surfaces }: RepairHost) {
  const { id, name } = record.manifest
  const button = settingButton('再试一次')
  const row = settingLine({ name: '「' + name + '」没起来', description: '', control: [button] })
  const description = row.querySelector<HTMLElement>('.oa-setting-description')!
  // The management channel takes a change only from inside an element that says so.
  row.dataset.oaPluginSettings = ''
  row.dataset.oaRepair = id
  // One that is switched on failed in this window alone, which needs no permission to try again.
  const isLocal = record.enabled
  function draw() {
    button.disabled = !isLocal && !repairs.isReady
    description.textContent = repairs.problem
    description.hidden = isLocal || !repairs.problem
  }
  button.onclick = (event) => {
    if (!isLocal) return void repairs.enable(event, id)
    surfaces.retry(id)
  }
  const stop = repairs.subscribe(draw)
  draw()
  const group = settingGroup(row)
  root.append(group)
  return { dispose() { stop(); group.remove() } }
}

export interface ReloadHost {
  /** Store what is unsaved and load the page anew. Rejects if the page stays. */
  reload(): Promise<void>
}

/** A view whose code or drawing failed. Its plugin still runs. A page of an older version finds its code again only anew. */
function mountFailure(root: HTMLElement, name: string, reason: ViewFailure, { reload }: ReloadHost, again: () => void) {
  const retry = settingButton('再试一次')
  retry.onclick = again
  const control = [retry]
  if (reason === 'missing') {
    const refresh = settingButton('刷新网页')
    refresh.onclick = async () => {
      refresh.disabled = true
      try { await reload() } catch {
        toast('没有刷新：后台没连上，或有改动还没存上')
        refresh.disabled = false
      }
    }
    control.push(refresh)
  }
  const description = reason === 'missing' ? '要用的文件没下载到，软件可能刚更新过' : '别的照常能用'
  const group = settingGroup(settingLine({ name, description, control }))
  root.append(group)
  return { dispose: () => group.remove() }
}

export function mountFailedPage(root: HTMLElement, reason: ViewFailure, host: ReloadHost, again: () => void) {
  return mountFailure(root, '这一页没打开', reason, host, again)
}
export function mountFailedPanel(root: HTMLElement, name: string, reason: ViewFailure, host: ReloadHost, again: () => void) {
  return mountFailure(root, '「' + name + '」没打开', reason, host, again)
}
