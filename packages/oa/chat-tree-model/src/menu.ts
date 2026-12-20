/** Menu eligibility and execution share the same projection of the current target. */
import type { directory } from './directory.ts'
import type { CopyField, Invoke, MenuGroup, MenuItem, MenuTarget, PluginAction, Ports, TreeRow } from './types.ts'

type Direct = Exclude<Invoke['action'], 'plugin' | 'preferences' | 'copy'>
type Inputs = {
  view: ReturnType<typeof directory>
  canPick: boolean
  shortcut: Ports['shortcut']
  plugins: readonly PluginAction[]
}

/** Select actions in keyboard and presentation order.
 * @param key Menu owner.
 * @param row Current row if it is still visible.
 * @param inputs Host facts and external contributions.
 * @returns Groups containing eligible actions only.
 */
export function menuFor(key: MenuTarget, row: TreeRow | undefined, inputs: Inputs): readonly MenuGroup[] {
  const { view, canPick, shortcut, plugins } = inputs
  const groups: MenuGroup[] = []
  function group(...options: (MenuItem | false | undefined)[]): void {
    const items = options.filter((item): item is MenuItem => !!item)
    if (items.length) groups.push({ type: 'actions', items })
  }
  function direct(action: Direct, count?: number): MenuItem {
    const command: Invoke = { type: 'invoke', key, action }
    const commandId = shortcut(command)
    const disabled = action === 'archiveProject' && count === 0
    return {
      action, disabled, ...(disabled ? {} : { command }),
      ...(commandId ? { commandId } : {}), ...(count === undefined ? {} : { value: String(count) }),
    }
  }
  function copy(field: CopyField, value: string): MenuItem {
    return { action: 'copy', field, value, disabled: false, command: { type: 'invoke', key, action: 'copy', field } }
  }

  if (key === 'tab') {
    group(direct('new'), direct('search'), canPick && direct('addProject'))
    group(direct('expandAll'), direct('collapseAll'), direct('showArchive'))
  } else if (row?.type === 'section') {
    switch (row.section) {
      case 'projects':
        group(canPick && direct('addProject'))
        group(direct('expandAll'), direct('collapseAll'))
        break
      case 'unassigned':
        group(direct('new'), direct('showArchive', view.archived.get(null) ?? 0))
        break
      case 'pins':
        group(view.pinRows.every(session => session.can.includes('unpin')) && direct('unpinAll'))
        break
      default: break
    }
  } else if (row?.type === 'project') {
    const { project } = row
    if (project.availability === 'missing') {
      group(canPick && direct('relocate'), copy('path', project.path))
      group(direct('removeProject'))
      return groups
    }
    group(project.can.includes('new') && direct('new'))
    group(project.can.includes('reveal') && direct('reveal'), copy('path', project.path))
    group(row.unread > 0 && direct('readProject'), direct('showArchive', row.archived),
      project.can.includes('archive') && direct('archiveProject', row.archivable))
    group(project.can.includes('rename') && direct('rename'), direct('removeProject'))
  } else if (row?.type === 'node' && 'session' in row.node) {
    const { session } = row.node
    const can = session.can
    if (session.archived || row.node.edge || view.forest.nodes.get(session.id)?.isCycleAnchor) return groups
    if (can.includes('open')) group(direct('open'), direct('openNew'))
    const pin = row.pinned ? 'unpin' : 'pin'
    const mark = session.status.unread ? 'read' : 'unread'
    const canMark = can.includes(mark) && (mark === 'read' || (!row.aggregate.running && !session.status.pending))
    group(can.includes(pin) && direct(pin), canMark && direct(mark), direct('select'))
    const items: MenuItem[] = []
    if (session.title !== null) items.push(copy('title', session.title))
    items.push(copy('id', session.id))
    if (session.project && session.cwd) items.push(copy('path', session.cwd))
    group({ action: 'copy', disabled: false, items })
    group(!!session.project && !!session.cwd && can.includes('reveal') && direct('reveal'))
    groups.push({ type: 'plugins', session: session.id, actions: plugins })
    const archive = row.aggregate.running ? 'stopArchive' : 'archive'
    group(can.includes('rename') && direct('rename'), session.status.running && can.includes('stop') && direct('stop'),
      can.includes('archive') && direct(archive))
  }
  return groups
}

/** Match a previously issued command against current permissions and copy values.
 * @param groups Fresh menu resolution.
 * @param command Requested action.
 * @returns The currently enabled entry, if any.
 */
export function enabledItem(groups: readonly MenuGroup[], command: Invoke): MenuItem | undefined {
  for (const group of groups) {
    if (group.type !== 'actions') continue
    for (const entry of group.items) {
      if (entry.disabled) continue
      if (command.action === 'copy') {
        const child = (entry.items ?? [entry]).find(item => item.field === command.field && !item.disabled)
        if (child) return child
      } else if (entry.command?.action === command.action) return entry
    }
  }
  return undefined
}
