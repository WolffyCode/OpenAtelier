import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { projectContent } from '../src/images.ts'

it('limits project content to bounded regular files inside the recorded working directory', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'project-content-'))
  const root = join(parent, 'app')
  const signal = new AbortController().signal
  try {
    await mkdir(root)
    await writeFile(join(root, 'a'), 'a\nb\nc\nd\ne\nf')
    await writeFile(join(parent, 'outside'), 'hidden')
    await symlink(parent, join(root, 'link'))
    await writeFile(join(root, 'large'), 'a'.repeat(1_000_001))
    expect(await projectContent(root, 'a', 2, signal)).toBe('a\nb\nc\nd')
    for (const path of ['../outside','link/outside','large']) {
      await expect(projectContent(root, path, 'report', signal)).rejects.toThrow()
    }
    await expect(projectContent(root, 'a', 'image', signal)).rejects.toThrow()
  } finally { await rm(parent, { recursive: true, force: true }) }
})
