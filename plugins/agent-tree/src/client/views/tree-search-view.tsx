import { formatMessage } from '@openatelier/sdk';
import { Icon, IconButton, useText } from '@openatelier/ui';
import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { keyActionOf, SEARCH_BOX_KEYS } from '../models/tree-keys.ts';
import type { SearchHit, SearchResult, TextMatch } from '../models/tree-search.ts';
import { StateMark, TimeLabel } from './tree-row.tsx';
import styles from './tree.module.css';

const SEARCH_ICON = 14;
const ROW_ICON = 14;
const CLOSE_ICON = 'x';
const SEARCH_TYPE = 'search';
const OPTION_ROLE = 'option';
const LISTBOX_ROLE = 'listbox';
const CONVERSATION_ICON = 'bot';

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

function Highlighted(props: {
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

function HitRow(props: {
  readonly hit: SearchHit;
  readonly isActive: boolean;
  readonly nowMs: number;
  readonly onOpen: (hit: SearchHit) => void;
}): ReactNode {
  const { hit, isActive } = props;
  const text = useText(treeMessages);
  return (
    <div
      role={OPTION_ROLE}
      className={styles.row}
      data-row-key={hit.key}
      data-selected={isActive}
      aria-selected={isActive}
      onClick={() => props.onOpen(hit)}
    >
      <StateMark state={hit.state} />
      <span className={styles.icon}>
        <Icon name={CONVERSATION_ICON} size={ROW_ICON} />
      </span>
      <span
        className={styles.title}
        data-untitled={hit.title === null}
        title={hit.title ?? text.untitled}
      >
        {hit.title === null ? (
          text.untitled
        ) : (
          <Highlighted text={hit.title} match={hit.titleMatch} />
        )}
      </span>
      <TimeLabel time={hit.time} nowMs={props.nowMs} />
    </div>
  );
}

/** 搜索结果：按项目分组，命中的字高亮；底下一行写有几个结果、怎么用键盘。 */
export function SearchResults(props: {
  readonly result: SearchResult;
  readonly query: string;
  readonly activeKey: string | null;
  readonly nowMs: number;
  readonly onOpen: (hit: SearchHit) => void;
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
            <HitRow
              key={hit.key}
              hit={hit}
              isActive={hit.key === activeKey}
              nowMs={props.nowMs}
              onOpen={props.onOpen}
            />
          ))}
        </div>
      ))}
      <div className={styles.searchFooter}>
        {formatMessage(text.searchFooter, { count: result.hitCount })}
      </div>
    </div>
  );
}
