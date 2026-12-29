import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, identity, type Identity } from '@openatelier/backend-core-guard'
import { terminate, type Family } from './cleanup.ts'

interface RecordFile extends Identity {
  shells: [string, Family][]
}

function helpers(root: string, id: string) {
  if (!id || id === '.' || id === '..' || id.includes('/')) throw new Error('终端编号不是有效目录名')
  return join(root, 'terminal', 'shell', id)
}

export async function recover(root: string) {
  const run = join(root, 'run', 'terminal')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  for (const name of readdirSync(run)) {
    if (!/^[a-f0-9]{8}\.json$/.test(name)) continue
    const path = join(run, name)
    const record: RecordFile = JSON.parse(readFileSync(path, 'utf8'))
    if (alive(record)) continue
    await Promise.all(record.shells.map(async ([id, family]) => {
      await terminate(family, 'recover')
      rmSync(helpers(root, id), { recursive: true, force: true })
    }))
    rmSync(path + '.pending', { force: true })
    rmSync(path, { force: true })
  }
}

export class Records {
  readonly root: string
  readonly path: string
  private readonly owner = identity(process.pid)
  private readonly shells = new Map<string, Family>()

  constructor(root: string) {
    this.root = root
    this.path = join(root, 'run', 'terminal', `${randomUUID().slice(0, 8)}.json`)
    this.save()
  }

  directory(id: string) {
    return helpers(this.root, id)
  }

  replace(id: string, family: Family) {
    this.shells.set(id, family)
    this.save()
  }

  remove(id: string) {
    rmSync(this.directory(id), { recursive: true, force: true })
    this.shells.delete(id)
    this.save()
  }

  private save() {
    const record: RecordFile = { ...this.owner, shells: [...this.shells] }
    writeFileSync(this.path + '.pending', JSON.stringify(record), { mode: 0o600 })
    renameSync(this.path + '.pending', this.path)
  }

  dispose() { rmSync(this.path, { force: true }) }
}
