import type {
  CodeToolbarLabels,
  DiffBlockLabels,
  JsonTreeLabels,
  MarkdownLabels,
  ReadBlockLabels,
  SearchBlockLabels,
  TerminalBlockLabels,
  WebBlockLabels,
} from '../src/client/index.ts'

export const codeToolbarLabels: CodeToolbarLabels = {
  codeLabel: '代码块', wrapLabel: '自动换行', unwrapLabel: '取消自动换行', closeLabel: '收起', openLabel: '展开',
  linesLabel: count => `${count} 行`, expandRestLabel: hidden => `展开其余 ${hidden} 行`, collapseRestLabel: '收起',
  expandAllLabel: '展开全部', previewLabel: '预览', sourceLabel: '源码',
}

export const markdownLabels: MarkdownLabels = {
  code: { copyLabel: '复制', copiedLabel: '复制成功' },
  footnotes: 'Footnotes',
}

export const diffBlockLabels: DiffBlockLabels = { ...codeToolbarLabels, copy: '复制', copied: '复制成功' }

export const readBlockLabels: ReadBlockLabels = {
  ...codeToolbarLabels, window: (shown, total) => `显示 ${shown} / ${total} 行`, copy: '复制', copied: '复制成功',
}

export const searchBlockLabels: SearchBlockLabels = {
  pathsSummary: (shown, total, truncated) => truncated
    ? `显示 ${shown} / 共 ${total} 个路径`
    : `${shown} 个路径`,
  matchesSummary: (shown, total, files, truncated) => truncated
    ? `显示 ${shown} / 共 ${total} 处匹配 · ${files} 个文件`
    : `${shown} 处匹配 · ${files} 个文件`,
  copy: '复制', copied: '复制成功', noResults: '无结果',
  collapseAria: '收起结果',
  expandAria: hidden => `展开其余 ${hidden} 行结果`,
  collapse: '收起', expand: hidden => `… 其余 ${hidden} 行`,
}

export const terminalBlockLabels: TerminalBlockLabels = {
  ...codeToolbarLabels,
  signal: signal => `信号 ${signal}`,
  exitCode: code => `退出码 ${code}`,
  noExitCode: '未正常退出',
  running: '运行中', failed: '失败', done: '已完成',
  copy: '复制', copied: '复制成功', noOutput: '无输出',
}

export const jsonTreeLabels: JsonTreeLabels = {
  copyValue: 'Copy value', copyJson: 'Copy JSON', copyPath: 'Copy property path',
  copyPrettyJson: 'Copy pretty JSON', copyCompactJson: 'Copy compact JSON',
  copied: 'Copied', copyFailed: 'Copy failed',
  collapseNode: 'Collapse JSON node', expandNode: 'Expand JSON node',
  copyButtonTitle: action => `${action}; right-click for copy options`,
}

export const webBlockLabels: WebBlockLabels = {
  noResults: '未找到结果', sourcesTruncated: '来源列表已截断',
  http: 'HTTP', contentTruncated: '内容已截断', markdown: markdownLabels,
}
