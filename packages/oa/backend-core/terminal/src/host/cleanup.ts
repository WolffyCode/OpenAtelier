// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/terminal.ts (MIT, see NOTICE).
import { setTimeout as delay } from 'node:timers/promises'
import { alive, processes, signal, type Identity, type ProcessRow } from '@openatelier/backend-core-guard'

export interface Family {
  shell: Identity
  tty: string
  members: Identity[]
}

function addChildren(known: Map<number, Identity>, rows: Map<number, ProcessRow>) {
  const children = new Map<number, ProcessRow[]>()
  for (const row of rows.values()) {
    const list = children.get(row.parent) ?? []
    list.push(row)
    children.set(row.parent, list)
  }
  // Map iteration includes newly adopted parents, irrespective of ps ordering.
  for (const pid of known.keys()) {
    for (const child of children.get(pid) ?? []) known.set(child.pid, child)
  }
}

export function members(family: Family, rows: Map<number, ProcessRow>, previous: Identity[] = []): Identity[] {
  const known = new Map<number, Identity>()
  for (const member of previous) {
    if (alive(member, rows)) known.set(member.pid, member)
  }
  const root = rows.get(family.shell.pid)
  if (root && alive(family.shell, rows)) {
    known.set(root.pid, root)
    // A different shell may already own this device after the original leader exits.
    if (root.tty.startsWith('ttys')) {
      family.tty = root.tty
      for (const row of rows.values()) {
        if (row.tty === root.tty) known.set(row.pid, row)
      }
    }
  }
  addChildren(known, rows)
  return [...known.values()].map(({ pid, started }) => ({ pid, started }))
}

export async function terminate(family: Family, mode: 'close' | 'recover') {
  let known = mode === 'recover' || !alive(family.shell) ? family.members : []
  function scan() {
    const rows = processes()
    if (mode === 'recover') return known.filter(target => alive(target, rows))
    return members(family, rows, known)
  }
  for (const name of ['SIGHUP', 'SIGTERM', 'SIGKILL'] as const) {
    known = scan()
    if (!known.length) return
    for (const target of known) signal(target, name)
    if (name !== 'SIGKILL') await delay(400)
  }
  while (known.length) {
    await delay(20)
    known = scan()
    for (const target of known) signal(target, 'SIGKILL')
  }
}
