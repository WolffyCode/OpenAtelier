import { chatPlugin } from '@openatelier/plugin-chat/plugin'
import { managerPlugin, type ManagerHost } from '@openatelier/plugin-manager/plugin'
import { settingsCore, settingsPlugin, type SettingsCoreHost } from '@openatelier/plugin-settings/plugin'
import { terminalCore, terminalPlugin } from '@openatelier/plugin-terminal/plugin'

export const official = (host: ManagerHost & SettingsCoreHost) => [
  chatPlugin,
  terminalCore,
  terminalPlugin,
  settingsCore(host),
  settingsPlugin,
  managerPlugin(host),
]
