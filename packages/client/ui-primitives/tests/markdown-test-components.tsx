import type { ComponentProps } from 'react'
import {
  JsonBlock as LocalizedJsonBlock,
  MarkdownText as LocalizedMarkdownText,
  RemoteImagesProvider,
  type MarkdownCodeLabels,
  type MarkdownLabels,
} from '../src/client/index.ts'
import { markdownLabels as defaultMarkdownLabels } from './labels.client.ts'

type MarkdownTextProps = Omit<ComponentProps<typeof LocalizedMarkdownText>, 'labels'> & {
  labels?: MarkdownLabels
  codeLabels?: MarkdownCodeLabels
}

const byHost = (host: string) => host

/** How a document looks where its images may load; that they wait anywhere else has a test of its own. */

export function MarkdownText({
  labels,
  codeLabels,
  ...props
}: MarkdownTextProps) {
  const resolved = labels ?? (codeLabels === undefined
    ? defaultMarkdownLabels
    : { ...defaultMarkdownLabels, code: codeLabels })
  return <RemoteImagesProvider loads ask={byHost}><LocalizedMarkdownText {...props} labels={resolved} /></RemoteImagesProvider>
}

type JsonBlockProps = Omit<ComponentProps<typeof LocalizedJsonBlock>, 'truncatedLabel'> & {
  truncatedLabel?: (total: number) => string
}

export function JsonBlock({ truncatedLabel, ...props }: JsonBlockProps) {
  return (
    <LocalizedJsonBlock
      {...props}
      truncatedLabel={truncatedLabel ?? (total => `… 已截断，共 ${total} 字符`)}
    />
  )
}
