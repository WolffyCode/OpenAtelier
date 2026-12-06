import { formatMessage } from '@openatelier/sdk';
import { Icon, joinClassNames, shortcutPopupProps, useText } from '@openatelier/ui';
import { useEffect, useRef, type MouseEvent, type ReactNode, type Ref } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { ConversationState } from '../models/conversation-state.ts';
import { relativeTimeOf } from '../models/relative-time.ts';
import { keyActionOf, RENAME_BOX_KEYS } from '../models/tree-keys.ts';
import { SECTION_KEYS, type TreeRow } from '../models/tree-rows.ts';
import styles from './tree.module.css';

const SMALL_ICON = 12;
const ROW_ICON = 14;
const BUTTON_ICON = 13;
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
  enter: 'chevron-right',
} as const;

type Text = ReturnType<typeof treeMessages.pick>;

/** 一行上的操作：点它、右键、悬停按钮；视图把它们转成树模型的命令。 */
export interface RowHandlers {
  readonly onActivate: (row: TreeRow) => void;
  /** 中键点对话：在新的对话卡中打开。 */
  readonly onOpenInNewCard: (row: TreeRow) => void;
  readonly onMenu: (row: TreeRow, anchor: { readonly x: number; readonly y: number }) => void;
  readonly onAddProject: () => void;
  readonly onNewConversation: (row: TreeRow) => void;
  /** 改名框交出了新标题（还没去空白）。 */
  readonly onRename: (row: TreeRow, title: string) => void;
  readonly onCancelRename: () => void;
  readonly onArchive: (row: TreeRow) => void;
  readonly onUnarchive: (row: TreeRow) => void;
}

/** 行首的状态：转圈、彩色圆点，已完成不标。 */
export function StateMark(props: { readonly state: ConversationState }): ReactNode {
  const text = useText(treeMessages);
  const { state } = props;
  if (state === 'done') {
    return <span className={styles.state} />;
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
export function TimeLabel(props: { readonly time: string; readonly nowMs: number }): ReactNode {
  const text = useText(treeMessages);
  const label = relativeLabelOf(props.time, props.nowMs, text);
  return <span className={joinClassNames(styles.meta, styles.swap)}>{label}</span>;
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
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.miniButton}
      aria-label={props.label}
      title={props.label}
      tabIndex={-1}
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

function SectionLine(props: {
  readonly row: RowOf<'section'>;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, handlers } = props;
  const text = useText(treeMessages);
  const isProjects = row.key === SECTION_KEYS.projects;
  const name = isProjects ? text.projects : text.chats;
  const addLabel = isProjects ? text.addProject : text.newConversation;
  const add = (): void => (isProjects ? handlers.onAddProject() : handlers.onNewConversation(row));
  return (
    <>
      <Chevron isOpen={!row.isCollapsed} />
      <span className={styles.title}>{name}</span>
      {row.isCollapsed ? <StateMark state={row.state} /> : null}
      <span className={styles.hoverActions} data-always={row.isEmpty}>
        <MiniButton icon={ICONS.add} label={addLabel} onClick={add} />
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
  return (
    <>
      <Chevron isOpen={!row.isCollapsed} />
      <span className={styles.icon}>
        <Icon name={row.isCollapsed ? ICONS.folder : ICONS.openFolder} size={ROW_ICON} />
      </span>
      <span className={joinClassNames(styles.title, styles.projectName)}>{row.name}</span>
      {row.isCollapsed ? <StateMark state={row.state} /> : null}
      <span className={joinClassNames(styles.meta, styles.swap)}>{row.conversationCount}</span>
      <span className={styles.hoverActions}>
        <MiniButton
          icon={ICONS.newHere}
          label={text.newConversationHere}
          onClick={() => handlers.onNewConversation(row)}
        />
        <MiniButton
          icon={ICONS.more}
          label={text.moreActions}
          onClick={(event) => handlers.onMenu(row, anchorBelow(event.currentTarget))}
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

function ConversationLine(props: {
  readonly row: RowOf<'conversation'>;
  readonly nowMs: number;
  readonly isRenaming: boolean;
  readonly handlers: RowHandlers;
}): ReactNode {
  const { row, nowMs, handlers } = props;
  const text = useText(treeMessages);
  return (
    <>
      <StateMark state={row.state} />
      <span className={styles.icon}>
        <Icon name={ICONS.conversation} size={ROW_ICON} />
      </span>
      {props.isRenaming ? (
        <RenameBox
          title={row.title ?? ''}
          onCommit={(title) => handlers.onRename(row, title)}
          onCancel={handlers.onCancelRename}
        />
      ) : (
        <span className={styles.title} data-untitled={row.title === null}>
          {row.title ?? text.untitled}
        </span>
      )}
      <TimeLabel time={row.time} nowMs={nowMs} />
      <span className={styles.hoverActions}>
        <MiniButton
          icon={ICONS.archive}
          label={text.archive}
          onClick={() => handlers.onArchive(row)}
        />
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
      <span className={styles.state} />
      <span className={styles.icon}>
        <Icon name={ICONS.conversation} size={ROW_ICON} />
      </span>
      <span className={styles.title} data-untitled={row.title === null}>
        {row.title ?? text.untitled}
      </span>
      <span className={joinClassNames(styles.meta, styles.swap)}>
        {archivedLabelOf(row.archivedAt, nowMs, text)}
      </span>
      <span className={styles.hoverActions}>
        <MiniButton
          icon={ICONS.restore}
          label={text.unarchive}
          onClick={() => handlers.onUnarchive(row)}
        />
      </span>
    </>
  );
}

function ArchivedEntryLine(props: { readonly row: RowOf<'archivedEntry'> }): ReactNode {
  const text = useText(treeMessages);
  return (
    <>
      <span className={styles.icon}>
        <Icon name={ICONS.archive} size={ROW_ICON} />
      </span>
      <span className={styles.title}>
        {formatMessage(text.archivedEntry, { count: props.row.count })}
      </span>
      <span className={styles.icon}>
        <Icon name={ICONS.enter} size={SMALL_ICON} />
      </span>
    </>
  );
}

type HintRow = RowOf<'showMore' | 'showLess' | 'empty' | 'archivedGroup' | 'loadMore'>;

// 只有一行字的行：「显示更多」「收起」「暂时为空」、已归档视图的组名和「加载更多」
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
  return row.kind === 'showLess' ? text.showLess : text.empty;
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
      <ConversationLine row={row} nowMs={nowMs} isRenaming={props.isRenaming} handlers={handlers} />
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

function depthOf(row: TreeRow): number {
  const isInProject =
    'parentKey' in row &&
    row.parentKey !== SECTION_KEYS.projects &&
    row.parentKey !== SECTION_KEYS.chats;
  return isInProject ? 1 : 0;
}

const CLASS_BY_KIND: Readonly<Record<TreeRow['kind'], string>> = {
  section: joinClassNames(styles.sectionHeader),
  project: joinClassNames(styles.row),
  conversation: joinClassNames(styles.row),
  showMore: joinClassNames(styles.row, styles.moreRow),
  showLess: joinClassNames(styles.row, styles.moreRow),
  empty: joinClassNames(styles.row, styles.emptyRow),
  archivedEntry: joinClassNames(styles.row, styles.moreRow, styles.archivedEntry),
  archivedGroup: joinClassNames(styles.groupHeader),
  archived: joinClassNames(styles.row),
  loadMore: joinClassNames(styles.row, styles.moreRow),
};

/** 列表上的一行。选中的那一行能拿到键盘焦点（其余的 tabIndex 是 -1），键盘在整个列表上处理。 */
export function TreeRowView(props: {
  readonly row: TreeRow;
  readonly isSelected: boolean;
  readonly isFocusTarget: boolean;
  readonly isMenuOpen: boolean;
  readonly isFlashing: boolean;
  readonly isRenaming: boolean;
  readonly nowMs: number;
  readonly handlers: RowHandlers;
  readonly ref: Ref<HTMLDivElement>;
}): ReactNode {
  const { row, handlers } = props;
  const isFoldable = row.kind === 'section' || row.kind === 'project';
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
      aria-selected={props.isSelected}
      aria-expanded={isFoldable ? !row.isCollapsed : undefined}
      tabIndex={props.isFocusTarget ? 0 : -1}
      title={title}
      onClick={() => handlers.onActivate(row)}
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
