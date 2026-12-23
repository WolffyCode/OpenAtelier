import type { ComponentProps } from 'react'
import {
  JsonBlock as LocalizedJsonBlock,
  MarkdownText as LocalizedMarkdownText,
  RemoteImagesProvider,
  type JsonBlockLabels,
  type MarkdownCodeLabels,
  type MarkdownLabels,
} from '../src/client/index.ts'
import { codeToolbarLabels, markdownLabels as defaultMarkdownLabels } from './labels.client.ts'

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

const jsonBlockLabels: JsonBlockLabels = {
  copyLabel: '复制', copiedLabel: '复制成功', toolbarLabels: codeToolbarLabels, truncatedLabel: total => `… 已截断，共 ${total} 字符`,
}

export function JsonBlock(props: Omit<ComponentProps<typeof LocalizedJsonBlock>, 'labels'>) {
  return <LocalizedJsonBlock {...props} labels={jsonBlockLabels} />
}
