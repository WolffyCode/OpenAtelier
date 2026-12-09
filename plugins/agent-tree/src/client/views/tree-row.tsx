import { formatMessage, relativeTimeOf } from '@openatelier/sdk';
import { Icon, joinClassNames, shortcutPopupProps, useText } from '@openatelier/ui';
import { useEffect, useRef, type MouseEvent, type ReactNode, type Ref } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { ConversationState } from '../models/conversation-state.ts';
import { keyActionOf, RENAME_BOX_KEYS } from '../models/tree-keys.ts';
import { SECTION_KEYS, type TreeRow } from '../models/tree-rows.ts';
import type { TextMatch } from '../models/tree-search.ts';
import { CliIcon } from './cli-icons.tsx';
import styles from './tree.module.css';

// 图标画出来的大小由样式按界面字号定（需求 0168），这里只是默认字号下的大小，也是笔画粗细的基准
const SMALL_ICON = 12;
const ROW_ICON = 16;
const BUTTON_ICON = 14;
const PLAIN_BUTTON = 'button';
const TREE_ITEM_ROLE = 'treeitem';
const IMAGE_ROLE = 'img';
const MIDDLE_BUTTON = 1;
const ICONS = {
  conversation: 'bot',
  chevron: 'chevron-down',
  folder: 'folder',
  openFolder: 'folder-open',
  add: 'plus',
  newHere: 'pencil',
  more: 'ellipsis',
  archive: 'archive',
  restore: 'archive-restore',
  unpin: 'pin-off',
  checked: 'check',
} as const;

type Text = ReturnType<typeof treeMessages.pick>;

/** 点一行时按着的键：⇧ 是连选，⌘（Ctrl）不进选择模式。 */
export interface RowPress {
  readonly isRange: boolean;
  readonly hasCommandKey: boolean;
}

/** 一行上的操作：点它、右键、悬停按钮；视图把它们转成树模型的命令。 */
export interface RowHandlers {
  readonly onActivate: (row: TreeRow, press: RowPress) => void;
  /** 中键点对话：在新的 agent对话框中打开。 */
  readonly onOpenInNewCard: (row: TreeRow) => void;
  readonly onMenu: (row: TreeRow, anchor: { readonly x: number; readonly y: number }) => void;
  readonly onAddProject: () => void;
  readonly onNewConversation: (row: TreeRow) => void;
  /** 改名框交出了新标题（还没去空白）。 */
  readonly onRename: (row: TreeRow, title: string) => void;
  readonly onCancelRename: () => void;
  readonly onArchive: (row: TreeRow) => void;
  readonly onUnarchive: (row: TreeRow) => void;
  readonly onSetPinned: (row: TreeRow, isPinned: boolean) => void;
}

/** 行尾时间前面的状态：转圈、彩色圆点，已完成不标（照 Codex，需求 0168）。 */
function StateMark(props: { readonly state: ConversationState }): ReactNode {
  const text = useText(treeMessages);
  const { state } = props;
  if (state === 'done') {
    return null;
  }
  const label = text[state];
  return (
    <span
      className={styles.state}
      role={IMAGE_ROLE}
      aria-label={label}
      title={label}
      data-state={state}
    >
      {state === 'running' ? (
        <span className={styles.spinner} />
      ) : (
        <span className={styles.dot} data-state={state} />
      )}
    </span>
  );
}

function relativeLabelOf(time: string, nowMs: number, text: Text): string {
  const relative = relativeTimeOf(time, nowMs);
  if (relative.unit === 'justNow' || relative.unit === 'yesterday') {
    return text[relative.unit];
  }
  return formatMessage(text[relative.unit], { count: relative.count });
}

// 「刚刚归档」「昨天归档」「N 天前归档」
function archivedLabelOf(archivedAt: string, nowMs: number, text: Text): string {
  const { unit } = relativeTimeOf(archivedAt, nowMs);
  if (unit === 'justNow') {
    return text.archivedJustNow;
  }
  if (unit === 'yesterday') {
    return text.archivedYesterday;
  }
  return formatMessage(text.archivedAgo, { time: relativeLabelOf(archivedAt, nowMs, text) });
}

/** 行尾的时间：刚刚、N 分钟、N 小时、昨天、N 天。 */
function TimeLabel(props: { readonly time: string; readonly nowMs: number }): ReactNode {
  const text = useText(treeMessages);
  const label = relativeLabelOf(props.time, props.nowMs, text);
  return (
    <span className={joinClassNames(styles.meta, styles.swap)} data-time={props.time}>
      {label}
    </span>
  );
}

/** 一段字，命中搜索词的那一段高亮；`match` 为 `null` 时原样。 */
export function Highlighted(props: {
  readonly text: string;
  readonly match: TextMatch | null;
}): ReactNode {
  const { text, match } = props;
  if (match === null) {
    return text;
  }
  return (
    <>
      {text.slice(0, match.start)}
      <mark className={styles.mark}>{text.slice(match.start, match.end)}</mark>
      {text.slice(match.end)}
    </>
  );
}

/** 对话的标题：放不下时省略，停上去系统提示写全；没标题的写「新对话」；`match` 是命中搜索词要高亮的那一段。 */
function ConversationTitle(props: {
  readonly title: string | null;
  readonly match: TextMatch | null;
}): ReactNode {
  const text = useText(treeMessages);
  const { title } = props;
  const shownTitle = title ?? text.untitled;
  return (
    <span className={styles.title} data-untitled={title === null} title={shownTitle}>
      {title === null ? shownTitle : <Highlighted text={title} match={props.match} />}
    </span>
  );
}

function Chevron(props: { readonly isOpen: boolean }): ReactNode {
  return (
    <span className={styles.chevron} data-open={props.isOpen}>
      <Icon name={ICONS.chevron} size={SMALL_ICON} />
    </span>
  );
}

function MiniButton(props: {
  readonly icon: string;
  readonly label: string;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  /** 是「⋯」：卡窄时悬停只留它（需求 0169）。 */
  readonly isMore?: boolean;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.miniButton}
      aria-label={props.label}
      title={props.label}
      tabIndex={-1}
      data-more={props.isMore}
      onClick={(event) => {
        event.stopPropagation();
        props.onClick(event);
      }}
    >
      <Icon name={props.icon} size={BUTTON_ICON} />
    </button>
  );
}

function anchorBelow(element: HTMLElement): { x: number; y: number } {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.bottom };
}

type RowOf<Kind extends TreeRow['kind']> = Extract<TreeRow, { readonly kind: Kind }>;

/** 悬停的「⋯」：开这一行的右键菜单，开在按钮下面。 */
function MoreButton(props: { readonly row: TreeRow; readonly handlers: RowHandlers }): ReactNode {
  const text = useText(treeMessages);
  return (
    <MiniButton
      icon={ICONS.more}
      label={text.moreActions}
      isMore
      onClick={(event) => props.handlers.onMenu(props.row, anchorBelow(event.currentTarget))}
    />
  );
}

// 「置顶」一组不能收起：只有名字，没有箭头；悬停只有「⋯」
function PinnedSectionLine(props: {
  readonly row: RowOf<'section'>;
  readonly handlers: RowHandlers;
}): ReactNode {
  const text = useText(treeMessages);
  return (
    <>
      <span className={styles.sectionName}>{text.pinned}</span>
      <span className={styles.grow} />
      <span className={styles.hoverActions}>
        <MoreButton row={props.row} handlers={props.handlers} />
      </span>
    </>
  );
}

function SectionLine(props: {
  readonly row: RowOf<'section'>;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, handlers } = props;
  const text = useText(treeMessages);
  if (row.section === 'pinned') {
    return <PinnedSectionLine row={row} handlers={handlers} />;
  }
  const isProjects = row.key === SECTION_KEYS.projects;
  const name = isProjects ? text.projects : text.chats;
  const addLabel = isProjects ? text.addProject : text.newConversation;
  const add = (): void => (isProjects ? handlers.onAddProject() : handlers.onNewConversation(row));
  // 照 Codex：名字在前、箭头在后；收起时最要紧的状态在右边，悬停时换成按钮
  return (
    <>
      <span className={styles.sectionName}>{name}</span>
      <Chevron isOpen={!row.isCollapsed} />
      <span className={styles.grow} />
      <span className={styles.swap}>
        {row.isCollapsed ? <StateMark state={row.state} /> : null}
      </span>
      <span className={styles.hoverActions}>
        <MiniButton icon={ICONS.add} label={addLabel} onClick={add} />
        <MoreButton row={row} handlers={handlers} />
      </span>
    </>
  );
}

function ProjectLine(props: {
  readonly row: RowOf<'project'>;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, handlers } = props;
  const text = useText(treeMessages);
  // 照 Codex：文件夹的开合就是展开收起，不另画箭头、不写个数；收起时最要紧的状态在右边，悬停时换成「⋯」「✎」
  return (
    <>
      <span className={styles.icon}>
        <Icon name={row.isCollapsed ? ICONS.folder : ICONS.openFolder} size={ROW_ICON} />
      </span>
      <span className={styles.title}>{row.name}</span>
      <span className={styles.swap}>
        {row.isCollapsed ? <StateMark state={row.state} /> : null}
      </span>
      <span className={styles.hoverActions}>
        <MoreButton row={row} handlers={handlers} />
        <MiniButton
          icon={ICONS.newHere}
          label={text.newConversationHere}
          onClick={() => handlers.onNewConversation(row)}
        />
      </span>
    </>
  );
}

// 改名框里的键、点击都只归它：不让列表的键盘走动，也不让点一下变成打开对话
function stopPropagation(event: { stopPropagation: () => void }): void {
  event.stopPropagation();
}

/** 原地改名：内容是现在的标题、全选着；↩ 和失去焦点交出去，Esc 不改。只交一次。 */
function RenameBox(props: {
  readonly title: string;
  readonly onCommit: (title: string) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const inputRef = useRef<HTMLInputElement>(null);
  const isFinished = useRef(false);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);
  const finish = (shouldCommit: boolean): void => {
    if (isFinished.current) {
      return;
    }
    isFinished.current = true;
    if (shouldCommit) {
      props.onCommit(inputRef.current?.value ?? props.title);
      return;
    }
    props.onCancel();
  };
  return (
    <input
      ref={inputRef}
      className={styles.renameBox}
      defaultValue={props.title}
      aria-label={text.renameLabel}
      {...shortcutPopupProps}
      onKeyDown={(event) => {
        event.stopPropagation();
        const action = keyActionOf(RENAME_BOX_KEYS, event);
        if (action !== undefined) {
          event.preventDefault();
          finish(action === 'commit');
        }
      }}
      onBlur={() => finish(true)}
      onClick={stopPropagation}
      onDoubleClick={stopPropagation}
      onContextMenu={stopPropagation}
    />
  );
}

/** 对话行首的图标：这个对话用的 CLI 自己的图标（需求 0134），没有的是通用的机器人。 */
function ConversationIcon(props: { readonly provider: string }): ReactNode {
  return (
    <span className={styles.icon}>
      <CliIcon
        provider={props.provider}
        size={ROW_ICON}
        fallback={<Icon name={ICONS.conversation} size={ROW_ICON} />}
      />
    </span>
  );
}

/** 一个对话那一行里面的东西：状态、图标、标题（或改名框）、时间、悬停按钮；列表和搜索结果都用它（需求 0133）。 */
export function ConversationLine(props: {
  readonly row: RowOf<'conversation'>;
  /** 标题里命中搜索词的那一段，列表上为 `null`。 */
  readonly titleMatch: TextMatch | null;
  readonly nowMs: number;
  readonly isRenaming: boolean;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, nowMs, handlers } = props;
  const text = useText(treeMessages);
  // 置顶了的是「取消置顶」；在跑的归档要先确认，悬停不给；都是「⋯」打开整份菜单
  const isArchivable = !row.isPinned && row.state !== 'running';
  return (
    <>
      <ConversationIcon provider={row.provider} />
      {props.isRenaming ? (
        <RenameBox
          title={row.title ?? ''}
          onCommit={(title) => handlers.onRename(row, title)}
          onCancel={handlers.onCancelRename}
        />
      ) : (
        <ConversationTitle title={row.title} match={props.titleMatch} />
      )}
      <StateMark state={row.state} />
      <TimeLabel time={row.time} nowMs={nowMs} />
      <span className={styles.hoverActions}>
        {row.isPinned ? (
          <MiniButton
            icon={ICONS.unpin}
            label={text.unpin}
            onClick={() => handlers.onSetPinned(row, false)}
          />
        ) : null}
        {isArchivable ? (
          <MiniButton
            icon={ICONS.archive}
            label={text.archive}
            onClick={() => handlers.onArchive(row)}
          />
        ) : null}
        <MoreButton row={row} handlers={handlers} />
      </span>
      <span className={styles.checkMark}>
        <Icon name={ICONS.checked} size={ROW_ICON} />
      </span>
    </>
  );
}

function ArchivedLine(props: {
  readonly row: RowOf<'archived'>;
  readonly nowMs: number;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, nowMs, handlers } = props;
  const text = useText(treeMessages);
  return (
    <>
      <ConversationIcon provider={row.provider} />
      <ConversationTitle title={row.title} match={null} />
      <span className={joinClassNames(styles.meta, styles.swap)} data-time={row.archivedAt}>
        {archivedLabelOf(row.archivedAt, nowMs, text)}
      </span>
      <span className={styles.hoverActions}>
        <MiniButton
          icon={ICONS.restore}
          label={text.unarchive}
          onClick={() => handlers.onUnarchive(row)}
        />
        <MoreButton row={row} handlers={handlers} />
      </span>
    </>
  );
}

type HintRow = RowOf<'showMore' | 'showLess' | 'empty' | 'archivedGroup' | 'loadMore'>;

// 「项目」分区空着是「暂无项目」，项目里、「对话」分区里空着是「暂无对话」
function emptyTextOf(row: RowOf<'empty'>, text: Text): string {
  return row.parentKey === SECTION_KEYS.projects ? text.noProjects : text.noConversations;
}

/** 列表最底下的「已归档 N」（需求 0168）：点进已归档视图。 */
function ArchivedEntryLine(props: { readonly row: RowOf<'archivedEntry'> }): ReactNode {
  const text = useText(treeMessages);
  return (
    <>
      <span className={styles.icon}>
        <Icon name={ICONS.archive} size={ROW_ICON} />
      </span>
      <span className={styles.title}>{text.archivedEntry}</span>
      <span className={styles.meta}>{props.row.count}</span>
    </>
  );
}

// 只有一行字的行：「显示更多」「收起」「暂无项目」「暂无对话」、已归档视图的组名和「加载更多」
function hintTextOf(row: HintRow, text: Text): string {
  if (row.kind === 'showMore') {
    return formatMessage(text.showMore, { count: row.hiddenCount });
  }
  if (row.kind === 'loadMore') {
    return formatMessage(text.loadMore, { count: row.remaining });
  }
  if (row.kind === 'archivedGroup') {
    return row.name ?? text.chats;
  }
  return row.kind === 'showLess' ? text.showLess : emptyTextOf(row, text);
}

function LineOf(props: {
  readonly row: TreeRow;
  readonly nowMs: number;
  readonly isRenaming: boolean;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, nowMs, handlers } = props;
  const text = useText(treeMessages);
  if (row.kind === 'section') {
    return <SectionLine row={row} handlers={handlers} />;
  }
  if (row.kind === 'project') {
    return <ProjectLine row={row} handlers={handlers} />;
  }
  if (row.kind === 'conversation') {
    return (
      <ConversationLine
        row={row}
        titleMatch={null}
        nowMs={nowMs}
        isRenaming={props.isRenaming}
        handlers={handlers}
      />
    );
  }
  if (row.kind === 'archived') {
    return <ArchivedLine row={row} nowMs={nowMs} handlers={handlers} />;
  }
  if (row.kind === 'archivedEntry') {
    return <ArchivedEntryLine row={row} />;
  }
  return <span className={styles.title}>{hintTextOf(row, text)}</span>;
}

const SECTION_KEY_SET: ReadonlySet<string> = new Set(Object.values(SECTION_KEYS));

// 项目、分区下面的提示行顶格（字照样跟项目名对齐）；对话和项目下面的行缩一格
function depthOf(row: TreeRow): number {
  // 对话不管在项目、「置顶」还是「对话」分区里都缩一格，图标跟项目名一列（需求 0169）
  const isConversation = row.kind === 'conversation';
  const isInProject = 'parentKey' in row && !SECTION_KEY_SET.has(row.parentKey);
  return isConversation || isInProject ? 1 : 0;
}

const CLASS_BY_KIND: Readonly<Record<TreeRow['kind'], string>> = {
  section: joinClassNames(styles.sectionHeader),
  project: joinClassNames(styles.row),
  conversation: joinClassNames(styles.row),
  showMore: joinClassNames(styles.row, styles.moreRow),
  showLess: joinClassNames(styles.row, styles.moreRow),
  empty: joinClassNames(styles.row, styles.emptyRow),
  archivedGroup: joinClassNames(styles.groupHeader),
  archived: joinClassNames(styles.row),
  loadMore: joinClassNames(styles.row, styles.moreRow),
  archivedEntry: joinClassNames(styles.row, styles.archivedEntry),
};

/** 列表上的一行。选中的那一行能拿到键盘焦点（其余的 tabIndex 是 -1），键盘在整个列表上处理。 */
export function TreeRowView(props: {
  readonly row: TreeRow;
  readonly isSelected: boolean;
  readonly isFocusTarget: boolean;
  readonly isMenuOpen: boolean;
  readonly isFlashing: boolean;
  readonly isRenaming: boolean;
  /** 选择模式里选上了。 */
  readonly isChecked: boolean;
  readonly nowMs: number;
  readonly handlers: RowHandlers;
  readonly ref: Ref<HTMLDivElement>;
}): ReactNode {
  const { row, handlers } = props;
  const isPinnedSection = row.kind === 'section' && row.section === 'pinned';
  const isFoldable = (row.kind === 'section' || row.kind === 'project') && !isPinnedSection;
  const title = row.kind === 'project' ? row.path : undefined;
  return (
    <div
      ref={props.ref}
      role={TREE_ITEM_ROLE}
      className={CLASS_BY_KIND[row.kind]}
      data-row-key={row.key}
      data-kind={row.kind}
      data-depth={depthOf(row)}
      data-selected={props.isSelected}
      data-menu-open={props.isMenuOpen}
      data-flash={props.isFlashing}
      data-checked={props.isChecked}
      aria-selected={props.isSelected}
      aria-expanded={isFoldable ? !row.isCollapsed : undefined}
      data-section={row.kind === 'section' ? row.section : undefined}
      tabIndex={props.isFocusTarget ? 0 : -1}
      title={title}
      onClick={(event) =>
        handlers.onActivate(row, {
          isRange: event.shiftKey,
          hasCommandKey: event.metaKey || event.ctrlKey,
        })
      }
      onMouseDown={(event) => {
        // 中键按下时浏览器会进自动滚动，先拦掉
        if (event.button === MIDDLE_BUTTON) {
          event.preventDefault();
        }
      }}
      onAuxClick={(event) => {
        if (event.button === MIDDLE_BUTTON) {
          handlers.onOpenInNewCard(row);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.onMenu(row, { x: event.clientX, y: event.clientY });
      }}
    >
      <LineOf row={row} nowMs={props.nowMs} isRenaming={props.isRenaming} handlers={handlers} />
    </div>
  );
}
