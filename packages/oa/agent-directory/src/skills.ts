/** The single skills of this Host, each with a copy of its own. */
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MarketOrigin, SkillEntry, SkillId, SkillPreview } from '@openatelier/agent-contracts/extensions'
import type { Adoption, FetchedPackage } from '@openatelier/agent-contracts/host'
import type { ExtensionStore, StoredExtensions } from './extension-store.ts'
import { failure } from './failures.ts'
import { newerThan } from './newer.ts'
import type { SkillCopies, Staged } from './plugin-copies.ts'
import { readSkillPackage, type SkillPackage, UnusablePackage } from './plugin-package.ts'

type StoredSkill = StoredExtensions['skills'][number]

/** Where a skill comes from: a directory the user chose, or a market. */
type SkillOrigin = { readonly path: string } | { readonly market: MarketOrigin }

function shown({ name, description, runs, allows }: SkillPackage) {
  return { name, description, runs, ...allows.length > 0 ? { allows } : {} }
}

/** Owns the stored skills and their copies. */
export class Skills {
  /** Skills whose directory held something else when a reader last began to follow. */
  private outdated: ReadonlySet<SkillId> = new Set()

  constructor(private readonly store: Pick<ExtensionStore, 'state' | 'update'>, private readonly copies: SkillCopies) {}

  /** Looks up once whether the directories skills were added from hold something else. */
  async lookAtSources(): Promise<void> {
    const { skills } = this.store.state
    const isOutdated = await Promise.all(skills.map(skill => this.copies.isOutdated(skill)))
    this.outdated = new Set(skills.filter((_skill, index) => isOutdated[index]).map(({ id }) => id))
  }

  /** @returns Every skill as its copy is. */
  entries(): Promise<SkillEntry[]> {
    return Promise.all(this.store.state.skills.map(skill => this.entry(skill)))
  }

  /** @param root Real path of a directory.
   * @returns The skill in it.
   */
  inspect(root: string): Promise<SkillPreview> {
    return this.copies.staged(root, async ({ directory, fingerprint }) => (
      { ...shown(await readSkillPackage(directory)), path: root, fingerprint }
    ))
  }

  /** @param root Real path of a directory.
   * @param fingerprint What the user agreed to.
   * @returns The skill, with a copy.
   */
  add(root: string, fingerprint: string): Promise<SkillEntry> {
    return this.copies.staged(root, async (copy) => {
      if (copy.fingerprint !== fingerprint) throw failure('stale')
      const known = this.store.state.skills.find(({ path }) => path === root)
      return this.entry(await this.keep(copy, { path: root }, known))
    })
  }

  /** @param fetched A skill from a market.
   * @returns What became of it.
   */
  adopt({ directory, market, replaces, agreed }: FetchedPackage): Promise<Adoption> {
    return this.copies.staged(directory, async (copy) => {
      const known = replaces === undefined ? undefined : this.store.state.skills.find(({ id }) => id === replaces)
      const newer = known === undefined ? undefined : await newerThan({
        kept: known.fingerprint, agreed, copy, read: readSkillPackage, inUse: this.copies.directoryOf(known.name),
      })
      if (newer) return { kind: 'differs', newer }
      return { kind: 'added', id: (await this.keep(copy, { market }, known)).id }
    })
  }

  /** @param id The skill to delete. */
  async remove(id: SkillId): Promise<void> {
    const skill = this.store.state.skills.find(entry => entry.id === id)
    if (!skill) return
    await this.store.update((state) => { state.skills = state.skills.filter(entry => entry.id !== id) })
    await this.copies.remove(skill.name)
  }

  private async keep(copy: Staged, origin: SkillOrigin, known: StoredSkill | undefined): Promise<StoredSkill> {
    const { name } = await readSkillPackage(copy.directory)
    // Directories of names that differ only in case are one on most desktops.
    const isTaken = this.store.state.skills.some(skill => skill !== known && skill.name.toLowerCase() === name.toLowerCase())
    if (isTaken) throw new UnusablePackage(name, 'name-taken')
    const { fingerprint } = copy
    const skill: StoredSkill = { id: known?.id ?? brandString<SkillId>(randomUUID()), name, fingerprint, ...origin }
    await this.copies.keep(copy, name)
    await this.store.update((state) => {
      const index = state.skills.findIndex(({ id }) => id === skill.id)
      if (index < 0) state.skills.push(skill)
      else state.skills[index] = skill
    })
    if (known !== undefined && known.name !== name) await this.copies.remove(known.name)
    this.outdated = new Set([...this.outdated].filter(id => id !== skill.id))
    return skill
  }

  private async entry({ id, name, path, market }: StoredSkill): Promise<SkillEntry> {
    const directory = this.copies.directoryOf(name)
    const base = {
      id, name, directory, description: market?.description ?? '', runs: [], ...path === undefined ? {} : { path }, ...market === undefined ? {} : { market },
      ...this.outdated.has(id) ? { hasUpdate: true as const } : {},
    }
    try {
      return { ...base, ...shown(await readSkillPackage(directory)), name, status: 'ready' }
    } catch (error) {
      const isThere = await realpath(directory).then(() => true, () => false)
      return { ...base, status: isThere ? 'invalid' : 'missing', problem: error instanceof Error ? error.message : String(error) }
    }
  }
}
