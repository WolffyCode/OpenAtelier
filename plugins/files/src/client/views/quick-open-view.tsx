// ⌘P 的弹层（需求 0089，照效果稿）：顶上搜索框（右边写在哪个文件夹里找），中间结果（文件图标、名字里命中的字标出来、
// 在哪个文件夹里，最近打开过的标一下），底下按键说明和条数。搜索框里 ↑↓ 选、↩ 打开、⇧↩ 在新卡片中打开，Esc 由弹层关
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  subtleScrollbar,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { quickOpenModel, QuickItem, QuickOpenState } from '../models/quick-open.ts';
import { FileIcon } from './file-icon.tsx';
import styles from './files.module.css';
import { HighlightedName } from './highlighted-name.tsx';

type QuickOpenHandle = ModelHandleOf<typeof quickOpenModel>;
type Text = ReturnType<typeof messages.pick>;

const SEARCH_ICON = 'search';
const SEARCH_ICON_SIZE = 15;
const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
const DIR_SEPARATOR = ' / ';
const KEYS = { next: 'ArrowDown', previous: 'ArrowUp', open: 'Enter' } as const;

function keyHandler(model: QuickOpenHandle): (event: KeyboardEvent) => void {
  return (event) => {
    const offsets: Readonly<Record<string, number>> = { [KEYS.next]: 1, [KEYS.previous]: -1 };
    const offset = offsets[event.key];
    if (offset !== undefined) {
      event.preventDefault();
      void model.dispatch('moveHot', { offset });
    } else if (event.key === KEYS.open) {
      event.preventDefault();
      void model.dispatch('choose', { placement: event.shiftKey ? 'new-card' : 'rule' });
    }
  };
}

function dirOf(item: QuickItem): string {
  return item.segments
    .slice(0, -1)
    .map((segment) => segment.label)
    .join(DIR_SEPARATOR);
}

function ResultRow(props: {
  readonly model: QuickOpenHandle;
  readonly item: QuickItem;
  readonly index: number;
  readonly isHot: boolean;
}): ReactNode {
  const { model, item, index, isHot } = props;
  const text = useText(messages);
  const ref = useRef<HTMLDivElement>(null);
  const name = item.segments.at(-1)?.label ?? item.path;
  useEffect(() => {
    if (isHot) {
      ref.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [isHot]);
  return (
    <div
      ref={ref}
      role={OPTION_ROLE}
      aria-selected={isHot}
      className={styles.quickRow}
      title={item.path}
      onPointerMove={() => !isHot && void model.dispatch('setHot', { index })}
      // 点下去不让搜索框丢焦点
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const placement = event.altKey || event.shiftKey ? 'new-card' : 'rule';
        void model.dispatch('choose', { placement, index });
      }}
    >
      <FileIcon name={name} isFolder={false} isExpanded={false} />
      <HighlightedName name={name} hits={item.hits} />
      <span className={styles.quickDir}>{dirOf(item)}</span>
      {item.isRecent ? <span className={styles.quickRecent}>{text.quickOpenRecent}</span> : null}
    </div>
  );
}

// 底下右边那一句：在找、几条、太多只列前面的、没找到、出错了；空着时写最近打开了几个
function statusOf(state: QuickOpenState, text: Text): string {
  const count = state.items.length;
  const byPhase: Readonly<Record<QuickOpenState['phase'], string>> = {
    idle: count === 0 ? text.quickOpenStart : formatMessage(text.quickOpenRecentCount, { count }),
    searching: text.searching,
    ready: count === 0 ? text.noResults : formatMessage(text.quickOpenCount, { count }),
    failed: text.searchFailed,
  };
  const isTooMany = state.phase === 'ready' && state.isTruncated;
  return isTooMany ? formatMessage(text.quickOpenTooMany, { count }) : byPhase[state.phase];
}

function Footer(props: { readonly state: QuickOpenState }): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.quickFooter}>
      <span>{text.quickOpenKeys}</span>
      <span className={styles.quickStatus}>{statusOf(props.state, text)}</span>
    </div>
  );
}

/** ⌘P 弹层的视图。 */
export function QuickOpenView(props: ViewProps<QuickOpenHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = useText(messages);
  // 框里的字放在视图里：命令排着队异步做，字等模型改完再回来的话光标会被挪到最后
  const [typed, setTyped] = useState(state.query);
  if (state.folder === null) {
    return <div className={styles.quickNoFolder}>{text.quickOpenNoFolder}</div>;
  }
  return (
    <div className={styles.quickOpen}>
      <label className={styles.quickInputRow}>
        <Icon name={SEARCH_ICON} size={SEARCH_ICON_SIZE} />
        <input
          className={styles.quickInput}
          aria-label={text.quickOpenName}
          placeholder={text.quickOpenPlaceholder}
          value={typed}
          autoFocus
          spellCheck={false}
          onChange={(event) => {
            setTyped(event.target.value);
            void model.dispatch('setQuery', { query: event.target.value });
          }}
          onKeyDown={keyHandler(model)}
        />
        <span className={styles.quickScope}>
          {formatMessage(text.quickOpenScope, { name: state.folder.name })}
        </span>
      </label>
      <div
        role={LISTBOX_ROLE}
        aria-label={text.quickOpenName}
        className={joinClassNames(styles.quickList, subtleScrollbar)}
      >
        {state.items.map((item, index) => (
          <ResultRow
            key={item.path}
            model={model}
            item={item}
            index={index}
            isHot={index === state.hot}
          />
        ))}
      </div>
      <Footer state={state} />
    </div>
  );
}
