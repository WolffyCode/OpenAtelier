/** The whole window as the application mounts it, without a backend and without plugins. */
import { PluginFeed, type ManagementCatalog } from '@openatelier/contracts-backend'
import { createPluginHost } from '@openatelier/frontend-plugin-kernel'
import { installStyle } from '@openatelier/frontend-ui-base'
import { mountShell, parseLayout, shellStyles, type Layout } from '../src/index.ts'

declare global { interface Window { shell: { layout: Layout } } }

installStyle(shellStyles)
const unused = () => Promise.reject(new Error('No backend here'))
const plugins = createPluginHost({ add() { throw new Error('No plugin here') }, reconnect() { /* No backend here. */ } }, [])
const layout = parseLayout({ revision: 0, layout: null })
window.shell = { layout }
mountShell(document.body, {
  scope: { instanceId: 'instance', workspaceId: 'workspace' }, layout, plugins, quit: unused,
  api: { invoke: unused, subscribe: () => new PluginFeed<never>(() => { /* Nothing to release. */ }) },
  change(next) { window.shell.layout = next },
  navigate() { /* The address stays. */ },
  management: {
    catalog: unused, inspect: unused, apply: unused,
    changes: () => new PluginFeed<ManagementCatalog>(() => { /* Nothing to release. */ }),
  },
})
