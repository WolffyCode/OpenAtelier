/** Code and a change as conversations draw them, by the public settings. */
import type { ReactNode } from 'react'
import { CodeBlock, codeToolbarLabels, DiffBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './AppearancePage.module.css'

const PATH = 'src/queue.ts'

const CODE = `import { readFile } from 'node:fs/promises'

/** Take the next job, or wait for one. */
export async function nextJob(queue: Queue, limit = 20) {
  const job = queue.waiting.shift()
  if (job === undefined) return null
  const body = await readFile(job.path, { encoding: 'utf8', signal: AbortSignal.timeout(queue.timeoutMs) })
  return { ...job, body, attempts: job.attempts + 1 }
}`

const BEFORE = `  const job = queue.waiting.shift()
  if (job === undefined) return null
  return { ...job, attempts: 1 }
}`

const AFTER = `  const job = queue.waiting.shift()
  if (job === undefined) return null
  // A job that failed before keeps its count, so the queue gives up on it after a while.
  return { ...job, attempts: job.attempts + 1 }
}`

const CHANGE = { path: PATH, oldText: BEFORE, newText: AFTER, starts: { old: 5, new: 5 } }

function PreviewCard({ title, theme, children }: { readonly title: string; readonly theme: string; readonly children: ReactNode }) {
  return <div className={css.card}>
    <header><b>{title}</b><span>{theme}</span></header>
    <div className={css.sample}>{children}</div>
  </div>
}

/**
 * Draw the two samples side by side.
 * @param props - the name of the code theme, and the copy.
 * @returns the samples.
 */
export function CodePreview({ theme, t }: { readonly theme: string; readonly t: TranslateNS<'oaAppearance'> }) {
  const labels = { ...codeToolbarLabels(t), copy: t('copy'), copied: t('copied') }
  return <div className={css.preview} data-oa-code-preview="">
    <PreviewCard title={t('preview.code')} theme={theme}>
      <CodeBlock code={CODE} lang="typescript" toolbarLabels={labels} copyLabel={labels.copy} copiedLabel={labels.copied} />
    </PreviewCard>
    <PreviewCard title={t('preview.changes')} theme={theme}>
      <DiffBlock diffs={[CHANGE]} labels={labels} />
    </PreviewCard>
  </div>
}
