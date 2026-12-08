// 目录树卡：没打开文件夹时只有一句说明和「打开文件夹…」；打开了是文件夹名那一行加上树。空文件夹、读不了各有一块提示
import { formatMessage, FS_FIND_MAX, type ClipboardErrorCode } from '@openatelier/sdk';
import {
  Button,
  Icon,
  IconButton,
  joinClassNames,
  subtleScrollbar,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { SEARCH_BOX_KEYS } from '../models/tree-keys.ts';
import type { TreeSearch } from '../models/tree-search.ts';
import type { FileTreeState, TreeAction, TreeNotice } from '../models/tree-state.ts';
import type { TreeTransfer } from '../models/tree-transfer.ts';
import { failureText } from './failure-text.ts';
import styles from './files.module.css';
import { RecentFolders } from './recent-folders.tsx';
import { TreeList, type FileTreeHandle } from './tree-list.tsx';

const PRIMARY = 'primary';
const BUTTON_TYPE = 'button';
const REFRESH_ICON = 'rotate-ccw';
const SEARCH_ICON = 'search';
const CLOSE_ICON = 'x';
const SEARCH_INPUT_TYPE = 'search';
const FOLDER_ICON = 'folder-open';
const PLACEHOLDER_ICON_SIZE = 28;
const ALERT_ROLE = 'alert';
const ALERT_DIALOG_ROLE = 'alertdialog';

type Text = ReturnType<typeof messages.pick>;

interface TreeViewProps {
  readonly model: FileTreeHandle;
  readonly state: FileTreeState;
}

function NoFolder(props: TreeViewProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  return (
    <div className={joinClassNames(styles.placeholder, subtleScrollbar)}>
      <div className={styles.placeholderTitle}>{text.noFolderTitle}</div>
      <div className={styles.placeholderHint}>{text.noFolderHint}</div>
      <Button variant={PRIMARY} onClick={() => void model.dispatch('openFolder', {})}>
        {text.openFolder}
      </Button>
      <RecentFolders model={model} recents={state.recents} />
    </div>
  );
}

function FolderBar(props: TreeViewProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  return (
    <div className={styles.folderBar}>
      <button
        type={BUTTON_TYPE}
        className={styles.folderName}
        title={text.changeFolder}
        onClick={() => void model.dispatch('openFolder', {})}
      >
        {state.folder?.name ?? text.cardType}
      </button>
      <span className={styles.folderBarSpacer} />
      <IconButton
        className={styles.folderBarButton}
        icon={SEARCH_ICON}
        label={text.searchInTree}
        onClick={() => void model.dispatch('openSearch', {})}
      />
      <IconButton
        className={styles.folderBarButton}
        icon={REFRESH_ICON}
        label={text.refresh}
        onClick={() => void model.dispatch('refresh', {})}
      />
    </div>
  );
}

type SearchKeyAction = (model: FileTreeHandle) => Promise<unknown>;

const SEARCH_KEY_ACTIONS: Readonly<Record<string, SearchKeyAction>> = {
  [SEARCH_BOX_KEYS.previous]: (model) =>
    model.dispatch('moveFocusBy', { offset: -1, isExtend: false }),
  [SEARCH_BOX_KEYS.next]: (model) => model.dispatch('moveFocusBy', { offset: 1, isExtend: false }),
  [SEARCH_BOX_KEYS.open]: (model) => model.dispatch('openFocused', { placement: 'rule' }),
  [SEARCH_BOX_KEYS.close]: (model) => model.dispatch('closeSearch', {}),
};

function searchKeyHandler(model: FileTreeHandle): (event: KeyboardEvent) => void {
  return (event) => {
    const action = SEARCH_KEY_ACTIONS[event.key];
    if (action !== undefined) {
      event.preventDefault();
      void action(model);
    }
  };
}

/** 搜着时文件夹名那一行换成搜索框：右边是「连续匹配」开关和「×」。 */
function SearchBar(props: {
  readonly model: FileTreeHandle;
  readonly search: TreeSearch;
}): ReactNode {
  const { model, search } = props;
  const text = useText(messages);
  return (
    <div className={styles.folderBar}>
      <input
        className={styles.searchBox}
        type={SEARCH_INPUT_TYPE}
        aria-label={text.searchInTree}
        placeholder={text.searchPlaceholder}
        value={search.query}
        autoFocus
        onChange={(event) => void model.dispatch('setSearchQuery', { query: event.target.value })}
        onKeyDown={searchKeyHandler(model)}
      />
      <button
        type={BUTTON_TYPE}
        className={styles.searchToggle}
        aria-pressed={search.isContiguous}
        aria-label={text.contiguous}
        title={text.contiguous}
        onClick={() =>
          void model.dispatch('setSearchContiguous', { isContiguous: !search.isContiguous })
        }
      >
        {text.contiguousShort}
      </button>
      <IconButton
        className={styles.folderBarButton}
        icon={CLOSE_ICON}
        label={text.closeSearch}
        onClick={() => void model.dispatch('closeSearch', {})}
      />
    </div>
  );
}

/** 搜着时结果上面的一句话：在找、没找到、太多了、出错了；正常有结果时没有。 */
function SearchStatus(props: { readonly search: TreeSearch }): ReactNode {
  const { search } = props;
  const text = useText(messages);
  const isEmpty = search.rows.length === 0;
  const messageByPhase: Readonly<Record<TreeSearch['phase'], string | null>> = {
    idle: null,
    searching: isEmpty ? text.searching : null,
    ready: isEmpty ? text.noResults : null,
    failed: text.searchFailed,
  };
  const truncated = search.isTruncated ? formatMessage(text.tooMany, { count: FS_FIND_MAX }) : null;
  const message = messageByPhase[search.phase] ?? truncated;
  return message === null ? null : <div className={styles.searchStatus}>{message}</div>;
}

function noticeTextOf(notice: TreeNotice, text: Text): string {
  if (notice.kind === 'irreversible') {
    return notice.reason === 'trash' ? text.cannotUndoTrash : text.cannotUndoReplace;
  }
  if (notice.kind === 'copyFailed') {
    const copyTexts: Readonly<Record<ClipboardErrorCode, string>> = {
      UNAVAILABLE: text.copyPathUnavailable,
      PERMISSION_DENIED: text.copyPathDenied,
      INTERNAL: text.copyPathFailed,
    };
    return copyTexts[notice.failure];
  }
  const templates: Readonly<Record<TreeAction, string>> = {
    create: text.noticeCreate,
    rename: text.noticeRename,
    trash: text.noticeTrash,
    reveal: text.noticeReveal,
    copyItems: text.noticeCopyItems,
    moveItems: text.noticeMoveItems,
    undo: text.noticeUndo,
  };
  return formatMessage(templates[notice.action], { reason: failureText(notice.failure, text) });
}

/** 顶上一条：上一件事为什么没成，或者上一步为什么不能撤销，带「知道了」。 */
function NoticeBar(props: {
  readonly model: FileTreeHandle;
  readonly notice: TreeNotice;
}): ReactNode {
  const { model, notice } = props;
  const text = useText(messages);
  return (
    <div role={ALERT_ROLE} className={styles.notice}>
      <span className={styles.noticeText}>{noticeTextOf(notice, text)}</span>
      <Button onClick={() => void model.dispatch('dismissNotice', {})}>{text.dismiss}</Button>
    </div>
  );
}

/** 粘贴、拖动停在重名上时顶上一条：问保留两者、替换还是停止（需求 0083）；正在拷、挪时写一句在做什么。 */
function TransferBar(props: {
  readonly model: FileTreeHandle;
  readonly transfer: TreeTransfer;
}): ReactNode {
  const { model, transfer } = props;
  const text = useText(messages);
  if (transfer.conflict === null) {
    const doing = transfer.mode === 'copy' ? text.copying : text.moving;
    return <div className={styles.busyStatus}>{doing}</div>;
  }
  const answer = (choice: 'keepBoth' | 'replace' | 'stop') => () =>
    void model.dispatch('resolveConflict', { choice });
  return (
    <div role={ALERT_DIALOG_ROLE} className={styles.question}>
      <span className={styles.questionText}>
        {formatMessage(text.conflictTitle, { name: transfer.conflict })}
      </span>
      <Button variant={PRIMARY} onClick={answer('keepBoth')}>
        {text.keepBoth}
      </Button>
      <Button onClick={answer('replace')}>{text.replace}</Button>
      <Button onClick={answer('stop')}>{text.stop}</Button>
    </div>
  );
}

function EmptyFolder(): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.placeholder}>
      <span className={styles.placeholderIcon}>
        <Icon name={FOLDER_ICON} size={PLACEHOLDER_ICON_SIZE} />
      </span>
      <div className={styles.placeholderHint}>{text.emptyFolder}</div>
    </div>
  );
}

function FolderFailure(props: TreeViewProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const failure = state.folder === null ? null : state.listings.get(state.folder.path)?.failure;
  return (
    <div className={styles.placeholder}>
      <div className={styles.placeholderHint}>{failureText(failure ?? 'other', text)}</div>
      <div className={styles.placeholderActions}>
        <Button onClick={() => void model.dispatch('refresh', {})}>{text.retry}</Button>
        <Button onClick={() => void model.dispatch('openFolder', {})}>{text.reopen}</Button>
      </div>
    </div>
  );
}

function TreeBody(props: TreeViewProps): ReactNode {
  const { state } = props;
  if (state.search !== null && state.search.query !== '') {
    return (
      <>
        <SearchStatus search={state.search} />
        <TreeList {...props} />
      </>
    );
  }
  const root = state.folder === null ? undefined : state.listings.get(state.folder.path);
  if (root === undefined || root.phase === 'loading') {
    return (
      <div className={styles.loadingRoot}>
        <span className={styles.spinner} />
      </div>
    );
  }
  if (root.phase === 'failed') {
    return <FolderFailure {...props} />;
  }
  if (state.rows.length === 0) {
    return <EmptyFolder />;
  }
  return <TreeList {...props} />;
}

/** 目录树卡的视图。 */
export function FileTreeView(props: ViewProps<FileTreeHandle>): ReactNode {
  const { model, isFocused } = props;
  const state = useModelState(model);
  // 得到焦点的目录树卡是 ⌘P 先搜的那张（需求 0092）
  useEffect(() => {
    if (isFocused) {
      void model.dispatch('noteFocused', {});
    }
  }, [model, isFocused]);
  if (state.folder === null) {
    return (
      <div className={styles.tree}>
        <NoFolder model={model} state={state} />
      </div>
    );
  }
  return (
    <div className={styles.tree}>
      {state.search === null ? (
        <FolderBar model={model} state={state} />
      ) : (
        <SearchBar model={model} search={state.search} />
      )}
      {state.transfer === null ? null : <TransferBar model={model} transfer={state.transfer} />}
      {state.notice === null ? null : <NoticeBar model={model} notice={state.notice} />}
      <TreeBody model={model} state={state} />
    </div>
  );
}
