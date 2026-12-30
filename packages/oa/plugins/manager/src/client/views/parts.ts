import type { PluginRecord } from '@openatelier/contracts-plugin'
import { issue, type PluginSettings, type Request } from '../model/index.ts'

export type PluginControls = {
  model: PluginSettings
  retry(id: string): void
  failed(id: string): boolean
  count(id: string): number
  settings(id: string): (() => void) | undefined
  submit(event: MouseEvent, item: PluginRecord, request: Request): void
}

export function problem({ failed }: PluginControls, item: PluginRecord) {
  if (item.enabled && failed(item.manifest.id)) return '界面加载失败'
  return issue(item)
}

export function blocked({ model }: Pick<PluginControls, 'model'>) {
  return model.readOnly || !model.available || !!model.pending || model.checking
}
