import { formatMessage, type ChatItem, type ToolDetail } from '@openatelier/sdk';
import { countDiffLines, UnifiedDiff, useText, type ChatItemViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { Disclosure } from './disclosure.tsx';
import { OutputBlock } from './output-block.tsx';
import styles from './views.module.css';

// 提问的细节是问题和回答，没有 type，另有自己的渲染器
type ToolItem = Extract<ChatItem, { data: { detail: ToolDetail } }>;

const JSON_INDENT = 2;
const SEPARATOR = ' · ';

type MessageKey = keyof Text;

// 每一类工具调用的图标和动词；动词为 null 的用 CLI 给的标签或工具名
const TOOL_KINDS: Readonly<Record<ToolDetail['type'], { icon: string; verb: MessageKey | null }>> =
  {
    shell: { icon: 'square-terminal', verb: 'shell' },
    read: { icon: 'file-text', verb: 'read' },
    edit: { icon: 'pencil', verb: 'edit' },
    write: { icon: 'file-plus', verb: 'write' },
    search: { icon: 'search', verb: 'search' },
    fetch: { icon: 'globe', verb: 'fetch' },
    sub_agent: { icon: 'bot', verb: 'subAgent' },
    worktree_setup: { icon: 'git-branch', verb: 'worktree' },
    plain_text: { icon: 'wrench', verb: null },
    plan: { icon: 'list-checks', verb: 'planTitle' },
    unknown: { icon: 'wrench', verb: null },
  };

function firstLine(value: string): string {
  return value.split('\n', 1)[0] ?? '';
}

function verbOf(detail: ToolDetail, name: string, text: Text): string {
  const verb = TOOL_KINDS[detail.type].verb;
  if (verb !== null) {
    return text[verb];
  }
  return detail.type === 'plain_text' ? (detail.label ?? name) : name;
}

// 一行里动词后面跟的目标：文件、命令的第一行、查询、网址、分支、子 agent 的说明
function targetOf(detail: ToolDetail): string {
  if ('filePath' in detail) {
    return detail.filePath;
  }
  if ('command' in detail) {
    return firstLine(detail.command);
  }
  if ('query' in detail) {
    return detail.query;
  }
  if ('url' in detail) {
    return detail.url;
  }
  if ('branchName' in detail) {
    return detail.branchName;
  }
  if (detail.type === 'sub_agent') {
    return detail.description ?? detail.subAgentType ?? '';
  }
  return '';
}

// 改动的 diff：引擎给了统一 diff 就用它，只给了改前改后就拼一个（删的行、加的行）
function diffOf(detail: Extract<ToolDetail, { type: 'edit' }>): string {
  if (detail.unifiedDiff !== undefined) {
    return detail.unifiedDiff;
  }
  const removed = (detail.oldString ?? '').split('\n').map((line) => `-${line}`);
  const added = (detail.newString ?? '').split('\n').map((line) => `+${line}`);
  return [...removed, ...added].join('\n');
}

function StatusTag(props: { readonly item: ToolItem }): ReactNode {
  const text = useText(messages);
  const { status, detail } = props.item.data;
  if (status === 'running') {
    return <span className={styles.spinner} />;
  }
  if (status === 'failed') {
    return <span className={styles.bad}>{SEPARATOR + text.toolFailed}</span>;
  }
  if (status === 'canceled') {
    return <span className={styles.muted}>{SEPARATOR + text.toolCanceled}</span>;
  }
  if (detail.type === 'shell' && typeof detail.exitCode === 'number') {
    const isSuccess = detail.exitCode === 0;
    const label = SEPARATOR + formatMessage(text.exitCode, { code: detail.exitCode });
    return <span className={isSuccess ? styles.good : styles.bad}>{label}</span>;
  }
  if (detail.type === 'edit') {
    const counts = countDiffLines(diffOf(detail));
    return (
      <span className={styles.counts}>
        <span className={styles.good}>{formatMessage(text.linesAdded, { n: counts.added })}</span>
        <span className={styles.bad}>
          {formatMessage(text.linesRemoved, { n: counts.removed })}
        </span>
      </span>
    );
  }
  return null;
}

function Output(props: { readonly value: string | undefined }): ReactNode {
  const text = useText(messages);
  const value = props.value === undefined || props.value === '' ? text.noOutput : props.value;
  return <OutputBlock>{value}</OutputBlock>;
}

function json(value: unknown): string {
  return JSON.stringify(value, null, JSON_INDENT);
}

function searchResultOf(detail: Extract<ToolDetail, { type: 'search' }>): string | undefined {
  if (detail.filePaths !== undefined) {
    return detail.filePaths.join('\n');
  }
  if (detail.webResults !== undefined) {
    return detail.webResults.map((result) => `${result.title}\n${result.url}`).join('\n\n');
  }
  return detail.content;
}

function subAgentLogOf(detail: Extract<ToolDetail, { type: 'sub_agent' }>): string | undefined {
  if (detail.actions === undefined) {
    return detail.log;
  }
  return detail.actions
    .map((action) => [action.toolName, action.summary].filter(Boolean).join(SEPARATOR))
    .join('\n');
}

function shellOutputOf(detail: Extract<ToolDetail, { type: 'shell' }>): string {
  return [`$ ${detail.command}`, detail.output ?? ''].join('\n');
}

// 展开后显示的文字（改动另画 diff）：命令和输出、读写的内容、搜到的、取到的、日志、原始数据
function outputOf(detail: ToolDetail): string | undefined {
  if (detail.type === 'shell') {
    return shellOutputOf(detail);
  }
  if (detail.type === 'search') {
    return searchResultOf(detail);
  }
  if (detail.type === 'sub_agent') {
    return subAgentLogOf(detail);
  }
  if (detail.type === 'unknown') {
    return json({ input: detail.input, output: detail.output });
  }
  if ('content' in detail) {
    return detail.content;
  }
  if ('text' in detail) {
    return detail.text;
  }
  if ('result' in detail) {
    return detail.result;
  }
  return 'log' in detail ? detail.log : undefined;
}

function DetailBody(props: { readonly detail: ToolDetail }): ReactNode {
  const { detail } = props;
  if (detail.type === 'edit') {
    return <UnifiedDiff diff={diffOf(detail)} />;
  }
  return <Output value={outputOf(detail)} />;
}

function isToolItem(item: ChatItem): item is ToolItem {
  return 'detail' in item.data && 'type' in item.data.detail;
}

/** 一次工具调用：一行「动词 目标 状态」，点开看这一步（改动看 diff、命令看输出、读写看内容）。 */
export function ToolCallView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, isExpanded, actions } = props;
  if (!isToolItem(item)) {
    return null;
  }
  const { detail, name } = item.data;
  const summary = (
    <span className={styles.toolSummary}>
      <span>{verbOf(detail, name, text)}</span>
      <span className={styles.target}>{targetOf(detail)}</span>
      <StatusTag item={item} />
    </span>
  );
  return (
    <Disclosure
      icon={TOOL_KINDS[detail.type].icon}
      summary={summary}
      isExpanded={isExpanded}
      onToggle={(next) => actions.setExpanded(next)}
    >
      <DetailBody detail={item.data.detail} />
      {item.data.error === null ? null : <OutputBlock isError>{json(item.data.error)}</OutputBlock>}
    </Disclosure>
  );
}
