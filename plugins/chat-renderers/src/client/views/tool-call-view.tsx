import {
  formatMessage,
  shortPathOf,
  type ChatItem,
  type PathBases,
  type ToolDetail,
} from '@openatelier/sdk';
import { countDiffLines, diffOfEdit, useText, type ChatItemViewProps } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import { shortCommandOf } from '../models/command-paths.ts';
import { lastLines, plainTerminalText } from '../models/terminal-text.ts';
import { testReportOf } from '../models/test-report.ts';
import { commandResultOf } from '../models/tool-error.ts';
import { toolTitleOf } from '../models/tool-name.ts';
import { testSummaryText } from './command-result.tsx';
import { ItemActionsProvider } from './content-tags.tsx';
import { Disclosure } from './disclosure.tsx';
import { OutputBlock } from './output-block.tsx';
import { ToolDetailView } from './tool-details.tsx';
import styles from './views.module.css';

// 提问的细节是问题和回答，没有 type，另有自己的渲染器
type ToolItem = Extract<ChatItem, { data: { detail: ToolDetail } }>;

const SEPARATOR = ' · ';
/** 命令在跑、没点开时露出最后这么多行。 */
const LIVE_LINES = 8;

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
  const title = toolTitleOf(name);
  return detail.type === 'plain_text' ? (detail.label ?? title) : title;
}

// 一行里动词后面跟的、不是路径的目标：查询、网址、分支、子 agent 的说明
function plainTargetOf(detail: ToolDetail): string {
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

/** 一行里动词后面跟的目标：显示的字，和悬停时给的原文。 */
interface Target {
  readonly text: string;
  readonly full: string;
}

// 文件、命令的第一行里的路径按对话目录、主目录缩短，原文放进悬停提示
function targetOf(detail: ToolDetail, bases: PathBases): Target {
  if ('filePath' in detail) {
    return { text: shortPathOf(detail.filePath, bases), full: detail.filePath };
  }
  if ('command' in detail) {
    const line = firstLine(detail.command);
    return { text: shortCommandOf(line, bases), full: line };
  }
  const plain = plainTargetOf(detail);
  return { text: plain, full: plain };
}

// 跑完的命令：认得出测试结果写几条过了、几条没过，认不出写退出码，连退出码都没有的看 `fallback`
function ShellResult(props: {
  readonly item: Extract<ChatItem, { kind: 'tool.shell' }>;
  readonly fallback: ReactNode;
}): ReactNode {
  const text = useText(messages);
  const { detail, error } = props.item.data;
  const { output, exitCode } = useMemo(() => commandResultOf(detail, error), [detail, error]);
  const report = useMemo(() => testReportOf(output), [output]);
  if (report !== null) {
    const tone = report.failed === 0 ? styles.good : styles.bad;
    return <span className={tone}>{SEPARATOR + testSummaryText(report, text)}</span>;
  }
  if (exitCode === null) {
    return props.fallback;
  }
  const tone = exitCode === 0 ? styles.good : styles.bad;
  return (
    <span className={tone}>{SEPARATOR + formatMessage(text.exitCode, { code: exitCode })}</span>
  );
}

function EditCounts(props: { readonly diff: string }): ReactNode {
  const text = useText(messages);
  const counts = useMemo(() => countDiffLines(props.diff), [props.diff]);
  return (
    <span className={styles.counts}>
      {counts.added === 0 ? null : (
        <span className={styles.good}>{formatMessage(text.linesAdded, { n: counts.added })}</span>
      )}
      {counts.removed === 0 ? null : (
        <span className={styles.bad}>
          {formatMessage(text.linesRemoved, { n: counts.removed })}
        </span>
      )}
    </span>
  );
}

function StatusTag(props: { readonly item: ToolItem }): ReactNode {
  const text = useText(messages);
  const { item } = props;
  const { status, detail } = item.data;
  if (status === 'running') {
    return <span className={styles.spinner} />;
  }
  if (status === 'canceled') {
    return <span className={styles.muted}>{SEPARATOR + text.toolCanceled}</span>;
  }
  const failure =
    status === 'failed' ? <span className={styles.bad}>{SEPARATOR + text.toolFailed}</span> : null;
  if (item.kind === 'tool.shell') {
    return <ShellResult item={item} fallback={failure} />;
  }
  const isEdited = detail.type === 'edit' && failure === null;
  return isEdited ? <EditCounts diff={diffOfEdit(detail)} /> : failure;
}

// 命令在跑：最后几行输出，新的一行来了就往上顶
function liveOutputOf(item: ToolItem): string {
  const { status, detail } = item.data;
  const isLive = status === 'running' && detail.type === 'shell';
  return isLive ? lastLines(plainTerminalText(detail.output ?? ''), LIVE_LINES) : '';
}

function isToolItem(item: ChatItem): item is ToolItem {
  return 'detail' in item.data && 'type' in item.data.detail;
}

/** 一次工具调用：一行「动词 目标 结果」，点开看这一步；命令在跑时下面露着最后几行输出。 */
export function ToolCallView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, session, isExpanded, actions } = props;
  if (!isToolItem(item)) {
    return null;
  }
  const { detail, name, error } = item.data;
  const liveOutput = liveOutputOf(item);
  const target = targetOf(detail, session);
  const summary = (
    <span className={styles.toolSummary}>
      <span className={styles.verb}>{verbOf(detail, name, text)}</span>
      <span className={styles.target} title={target.full}>
        {target.text}
      </span>
      <StatusTag item={item} />
    </span>
  );
  return (
    <ItemActionsProvider value={actions}>
      <Disclosure
        icon={TOOL_KINDS[detail.type].icon}
        summary={summary}
        peek={liveOutput === '' ? null : <OutputBlock>{liveOutput}</OutputBlock>}
        isExpanded={isExpanded}
        onToggle={(next) => actions.setExpanded(next)}
      >
        <ToolDetailView detail={detail} error={error} bases={session} />
      </Disclosure>
    </ItemActionsProvider>
  );
}
