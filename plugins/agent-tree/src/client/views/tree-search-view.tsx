import { formatMessage } from '@openatelier/sdk';
import { Icon, IconButton, useText } from '@openatelier/ui';
import type { KeyboardEvent, MouseEvent, ReactNode, Ref } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { keyActionOf, SEARCH_BOX_KEYS } from '../models/tree-keys.ts';
import type { SearchHit, SearchResult } from '../models/tree-search.ts';
import { ConversationLine, Highlighted, type RowHandlers } from './tree-row.tsx';
import styles from './tree.module.css';

const SEARCH_ICON = 14;
const CLOSE_ICON = 'x';
const SEARCH_TYPE = 'search';
const OPTION_ROLE = 'option';
const LISTBOX_ROLE = 'listbox';

/** 搜索框里的键要做的事，由 agent对话树转成模型命令。 */
export interface SearchBoxActions {
  readonly onQuery: (query: string) => void;
  readonly onStep: (direction: 'previous' | 'next') => void;
  readonly onOpen: () => void;
  /** Esc：有字先清空，没字再退出。 */
  readonly onEscape: () => void;
  /** 框右边的「退出搜索」：直接回到树。焦点已经不在框里（点开了一个结果）时，靠它回去。 */
  readonly onClose: () => void;
}

/** 顶上的搜索框：边打边筛；↑↓ 在结果里选、↩ 打开、Esc 先清空再退出，这几个键都不往外传；右边的 × 退出搜索。 */
export function SearchBox(props: {
  readonly query: string;
  readonly actions: SearchBoxActions;
  readonly ref: Ref<HTMLInputElement>;
}): ReactNode {
  const { query, actions } = props;
  const text = useText(treeMessages);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const action = keyActionOf(SEARCH_BOX_KEYS, event);
    if (action === undefined) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (action === 'previous' || action === 'next') {
      actions.onStep(action);
      return;
    }
    if (action === 'open') {
      actions.onOpen();
      return;
    }
    actions.onEscape();
  };
  return (
    <div className={styles.searchField}>
      <Icon name={SEARCH_TYPE} size={SEARCH_ICON} />
      <input
        ref={props.ref}
        type={SEARCH_TYPE}
        className={styles.searchInput}
        aria-label={text.search}
        placeholder={text.searchPlaceholder}
        value={query}
        onChange={(event) => actions.onQuery(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <IconButton
        icon={CLOSE_ICON}
        iconSize={SEARCH_ICON}
        label={text.closeSearch}
        className={styles.barIconButton}
        onClick={actions.onClose}
      />
    </div>
  );
}

/**
 * 搜索结果的行要的：现在的时间，开着菜单的、在改名的是哪一个，行上的操作（悬停按钮、右键、改名框，跟列表同一套），
 * 把行元素记下来（菜单对着它描线），点一行打开。
 */
export interface HitRowsContext {
  readonly nowMs: number;
  readonly menuRowKey: string | undefined;
  readonly renamingKey: string | null;
  readonly handlers: RowHandlers;
  readonly rowRef: (key: string) => Ref<HTMLDivElement>;
  readonly onOpen: (hit: SearchHit) => void;
}

/**
 * 结果行拿不了焦点，↑↓ ↩ 都在搜索框里认：在行上（连同悬停按钮）按下鼠标不把焦点从搜索框拿走，顺带挡掉中键按下后
 * 浏览器进自动滚动。改名框除外，它要拿焦点打字。
 */
function keepFocusInSearchBox(event: MouseEvent<HTMLDivElement>): void {
  const isInRenameBox = event.target instanceof HTMLInputElement;
  if (!isInRenameBox) {
    event.preventDefault();
  }
}

/** 搜索结果里的一行：里面跟列表上的对话行一样，右键开同一份菜单（需求 0133）；点它打开。 */
function HitRow(props: {
  readonly hit: SearchHit;
  readonly isActive: boolean;
  readonly rows: HitRowsContext;
}): ReactNode {
  const { hit, isActive, rows } = props;
  return (
    <div
      ref={rows.rowRef(hit.key)}
      role={OPTION_ROLE}
      className={styles.row}
      data-row-key={hit.key}
      data-selected={isActive}
      data-menu-open={hit.key === rows.menuRowKey}
      aria-selected={isActive}
      onMouseDown={keepFocusInSearchBox}
      onClick={() => rows.onOpen(hit)}
      onContextMenu={(event) => {
        event.preventDefault();
        rows.handlers.onMenu(hit, { x: event.clientX, y: event.clientY });
      }}
    >
      <ConversationLine
        row={hit}
        titleMatch={hit.titleMatch}
        nowMs={rows.nowMs}
        isRenaming={hit.key === rows.renamingKey}
        handlers={rows.handlers}
      />
    </div>
  );
}

/** 搜索结果：按项目分组，命中的字高亮；底下一行写有几个结果、怎么用键盘。 */
export function SearchResults(props: {
  readonly result: SearchResult;
  readonly query: string;
  readonly activeKey: string | null;
  readonly rows: HitRowsContext;
}): ReactNode {
  const { result, activeKey } = props;
  const text = useText(treeMessages);
  if (result.hitCount === 0) {
    return (
      <div className={styles.noResults}>
        {formatMessage(text.noResults, { query: props.query })}
      </div>
    );
  }
  return (
    <div role={LISTBOX_ROLE} aria-label={text.search}>
      {result.groups.map((group) => (
        <div key={group.key}>
          <div className={styles.groupHeader}>
            {group.name === null ? (
              text.chats
            ) : (
              <Highlighted text={group.name} match={group.nameMatch} />
            )}
          </div>
          {group.hits.map((hit) => (
            <HitRow key={hit.key} hit={hit} isActive={hit.key === activeKey} rows={props.rows} />
          ))}
        </div>
      ))}
      <div className={styles.searchFooter}>
        {formatMessage(text.searchFooter, { count: result.hitCount })}
      </div>
    </div>
  );
}
