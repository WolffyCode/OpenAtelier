import type { JsonValue, PathBases, ToolDetail } from '@openatelier/sdk';
import { diffOfEdit, Markdown, UnifiedDiff, useText } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { stackTraceOf } from '../models/stack-trace.ts';
import { testReportOf } from '../models/test-report.ts';
import { commandResultOf, toolErrorText } from '../models/tool-error.ts';
import { unwrapToolValue } from '../models/tool-name.ts';
import { StackPanel, TestPanel } from './command-result.tsx';
import { FileList, SourceList } from './content-tags.tsx';
import { FilePeek } from './file-peek.tsx';
import { JsonTree } from './json-tree.tsx';
import { OutputBlock } from './output-block.tsx';
import styles from './content.module.css';

type DetailOf<Type extends ToolDetail['type']> = Extract<ToolDetail, { type: Type }>;

const SEPARATOR = ' · ';
const PROMPT = '$ ';

function Output(props: { readonly value: string | undefined }): ReactNode {
  const text = useText(messages);
  const value = props.value === undefined || props.value === '' ? text.noOutput : props.value;
  return <OutputBlock>{value}</OutputBlock>;
}

function ToolError(props: { readonly text: string | null }): ReactNode {
  return props.text === null ? null : <OutputBlock isError>{props.text}</OutputBlock>;
}

// 认得出测试结果、报错的先画出来，原始的命令和输出总在下面
function ShellDetail(props: {
  readonly detail: DetailOf<'shell'>;
  readonly error: JsonValue;
  readonly bases: PathBases;
}): ReactNode {
  const { detail, error } = props;
  const { cwd, homePath } = props.bases;
  const { output, error: otherError } = useMemo(
    () => commandResultOf(detail, error),
    [detail, error],
  );
  const report = useMemo(() => testReportOf(output), [output]);
  const trace = useMemo(
    () => (report === null ? stackTraceOf(output, { cwd, homePath }) : null),
    [report, output, cwd, homePath],
  );
  return (
    <>
      {report === null ? null : <TestPanel report={report} />}
      {trace === null ? null : <StackPanel trace={trace} />}
      <OutputBlock>{[PROMPT + detail.command, output].join('\n')}</OutputBlock>
      <ToolError text={otherError} />
    </>
  );
}

function SearchDetail(props: { readonly detail: DetailOf<'search'> }): ReactNode {
  const { filePaths, webResults, content } = props.detail;
  if (webResults !== undefined && webResults.length > 0) {
    return <SourceList sources={webResults} />;
  }
  if (filePaths !== undefined && filePaths.length > 0) {
    return <FileList paths={filePaths} />;
  }
  return <Output value={content} />;
}

function FetchDetail(props: { readonly detail: DetailOf<'fetch'> }): ReactNode {
  const { url, result } = props.detail;
  return (
    <>
      <SourceList sources={[{ title: url, url }]} />
      {result === undefined ? null : (
        <div className={styles.peek}>
          <div className={styles.prose}>
            <Markdown text={result} />
          </div>
        </div>
      )}
    </>
  );
}

function UnknownDetail(props: {
  readonly input: JsonValue;
  readonly output: JsonValue;
}): ReactNode {
  const text = useText(messages);
  const parts = [
    { title: text.toolInput, value: unwrapToolValue(props.input) },
    { title: text.toolOutput, value: unwrapToolValue(props.output) },
  ];
  return <JsonTree parts={parts.filter((part) => part.value !== null)} />;
}

// 读、写、改文件：内容带行号，改动是 diff
function FileDetail(props: { readonly detail: DetailOf<'read' | 'write' | 'edit'> }): ReactNode {
  const { detail } = props;
  if (detail.type === 'edit') {
    return <UnifiedDiff diff={diffOfEdit(detail)} filePath={detail.filePath} />;
  }
  if (detail.content === undefined) {
    return <Output value={undefined} />;
  }
  const firstLine = detail.type === 'read' ? (detail.offset ?? 1) : 1;
  return <FilePeek path={detail.filePath} content={detail.content} firstLine={firstLine} />;
}

function textOf(
  detail: DetailOf<'sub_agent' | 'worktree_setup' | 'plain_text' | 'plan'>,
): string | undefined {
  if (detail.type === 'plain_text' || detail.type === 'plan') {
    return detail.text;
  }
  if (detail.type === 'worktree_setup' || detail.actions === undefined) {
    return detail.log;
  }
  return detail.actions
    .map((action) => [action.toolName, action.summary].filter(Boolean).join(SEPARATOR))
    .join('\n');
}

// 命令以外的每一类：有专门样子的用它，没有的按结构展开，只有文字的显示文字
function OtherDetail(props: {
  readonly detail: Exclude<ToolDetail, { type: 'shell' }>;
}): ReactNode {
  const { detail } = props;
  if ('filePath' in detail) {
    return <FileDetail detail={detail} />;
  }
  if (detail.type === 'search') {
    return <SearchDetail detail={detail} />;
  }
  if (detail.type === 'fetch') {
    return <FetchDetail detail={detail} />;
  }
  if (detail.type === 'unknown') {
    return <UnknownDetail input={detail.input} output={detail.output} />;
  }
  return <Output value={textOf(detail)} />;
}

/** 一步点开以后的内容：这一类工具自己的样子，没成功的下面写原因。 */
export function ToolDetailView(props: {
  readonly detail: ToolDetail;
  readonly error: JsonValue;
  /** 对话目录和主目录：调用栈里的路径照它们缩短。 */
  readonly bases: PathBases;
}): ReactNode {
  const { detail, error, bases } = props;
  if (detail.type === 'shell') {
    return <ShellDetail detail={detail} error={error} bases={bases} />;
  }
  return (
    <>
      <OtherDetail detail={detail} />
      <ToolError text={toolErrorText(error)} />
    </>
  );
}
