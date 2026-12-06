// 最简测试视图（需求 0035）：不是界面稿，够测试用就行——列出当前目录、过滤框、主按钮和取消。真界面另一条线做，到时换掉它
import { formatMessage, type ModelHandleOf, type PickMode } from '@openatelier/sdk';
import {
  Button,
  Icon,
  joinClassNames,
  TextInput,
  useDisplayText,
  useModelState,
  useText,
  type ButtonVariant,
  type ViewProps,
} from '@openatelier/ui';
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { PickerRow, PickerTarget } from '../models/picker-rows.ts';
import type { PickerState } from '../models/picker-session.ts';
import type { PickerModel } from '../models/picker.ts';
import { LIST_ROW_HEIGHT, listRowsInView, type Viewport } from '../models/visible-range.ts';
import styles from './picker-test-view.module.css';

type PickerHandle = ModelHandleOf<PickerModel>;
type Text = ReturnType<typeof messages.pick>;

const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
const STATUS_ROLE = 'status';
const ICON_SIZE = 14;
const FOLDER_ICON = 'folder';
const FILE_ICON = 'file-text';
const PATH_SEPARATOR = '、';
const NO_VIEWPORT: Viewport = { scrollTop: 0, width: 0, height: 0 };
const PRIMARY: ButtonVariant = 'primary';
const MULTIPLE_FILES: PickMode = 'files';

function viewportOf(list: HTMLElement): Viewport {
  return { scrollTop: list.scrollTop, width: list.clientWidth, height: list.clientHeight };
}

function gestureOf(event: MouseEvent): 'single' | 'toggle' | 'range' {
  if (event.metaKey) {
    return 'toggle';
  }
  return event.shiftKey ? 'range' : 'single';
}

function isFolderRow(row: PickerRow): boolean {
  return row.entry.kind === 'dir' || row.entry.linkTarget?.kind === 'dir';
}

function listingNotice(state: PickerState, text: Text): string | undefined {
  const { listing, rows, query } = state;
  if (listing.status === 'locating' || listing.status === 'loading') {
    return text.loading;
  }
  if (listing.status === 'failed') {
    const byFailure = {
      'not-found': text.notFound,
      'permission-denied': text.permissionDenied,
      timeout: text.timeout,
      unavailable: text.unavailable,
      failed: text.failed,
    } as const;
    return byFailure[listing.failure ?? 'failed'];
  }
  if (rows.length === 0) {
    return query === '' ? text.empty : text.noMatch;
  }
  return undefined;
}

function targetSummary(
  target: PickerTarget,
  text: Text,
  display: ReturnType<typeof useDisplayText>,
): string {
  const { blocker } = target;
  if (blocker?.kind === 'nothing-picked') {
    return text.nothingPicked;
  }
  if (blocker?.kind === 'unreadable') {
    return formatMessage(text.unreadable, { name: blocker.name });
  }
  if (blocker?.kind === 'disabled') {
    return formatMessage(text.disabled, { name: blocker.name, reason: display(blocker.reason) });
  }
  if (target.isCurrentDirectory) {
    return formatMessage(text.currentDirectory, { path: target.paths.join(PATH_SEPARATOR) });
  }
  return formatMessage(text.willPick, { paths: target.paths.join(PATH_SEPARATOR) });
}

function Row(props: {
  readonly row: PickerRow;
  readonly index: number;
  readonly isSelected: boolean;
  readonly model: PickerHandle;
}): ReactNode {
  const { row, model } = props;
  const display = useDisplayText();
  const { path } = row.entry;
  return (
    <div
      role={OPTION_ROLE}
      aria-selected={props.isSelected}
      aria-disabled={!row.canClick}
      className={joinClassNames(styles.row, props.isSelected && styles.selected)}
      style={{ top: props.index * LIST_ROW_HEIGHT }}
      onClick={(event) => void model.dispatch('click', { path, gesture: gestureOf(event) })}
      onDoubleClick={() => {
        if (isFolderRow(row)) {
          void model.dispatch('enter', { path });
        }
      }}
    >
      <Icon name={isFolderRow(row) ? FOLDER_ICON : FILE_ICON} size={ICON_SIZE} />
      <span className={styles.name}>{row.entry.name}</span>
      {row.disabledReason === undefined ? null : (
        <span className={styles.tag}>{display(row.disabledReason)}</span>
      )}
    </div>
  );
}

/** 只画看得见的那几十行：行高固定，按滚动位置直接算（0028 的 listRowsInView）。 */
function RowList(props: { readonly model: PickerHandle; readonly state: PickerState }): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const listRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(NO_VIEWPORT);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return undefined;
    }
    setViewport(viewportOf(list));
    const observer = new ResizeObserver(() => setViewport(viewportOf(list)));
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  const range = listRowsInView(state.rows.length, viewport);
  return (
    <div
      ref={listRef}
      role={LISTBOX_ROLE}
      aria-label={text.items}
      aria-multiselectable={state.options.mode === MULTIPLE_FILES}
      className={styles.list}
      onScroll={(event) => setViewport(viewportOf(event.currentTarget))}
    >
      <div className={styles.rows} style={{ height: range.totalHeight }}>
        {state.rows.slice(range.first, range.end).map((row, offset) => (
          <Row
            key={row.entry.path}
            row={row}
            index={range.first + offset}
            isSelected={state.selection.selected.has(row.entry.path)}
            model={model}
          />
        ))}
      </div>
    </div>
  );
}

/** 工具栏：返回、前进、上一级、当前路径、过滤框。有过滤词时 Esc 先清空，处理了就 preventDefault，弹层不关（界面设计第 5 节）。 */
function Toolbar(props: { readonly model: PickerHandle; readonly state: PickerState }): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const handleFilterKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && state.query !== '') {
      event.preventDefault();
      void model.dispatch('setQuery', { query: '' });
    }
  };
  return (
    <div className={styles.toolbar}>
      <Button disabled={state.back.length === 0} onClick={() => void model.dispatch('goBack', {})}>
        {text.back}
      </Button>
      <Button
        disabled={state.forward.length === 0}
        onClick={() => void model.dispatch('goForward', {})}
      >
        {text.forward}
      </Button>
      <Button
        disabled={state.listing.parent === null}
        onClick={() => void model.dispatch('goUp', {})}
      >
        {text.up}
      </Button>
      <span className={styles.path}>{state.listing.path}</span>
      <TextInput
        aria-label={text.filter}
        placeholder={text.filter}
        className={styles.filter}
        value={state.query}
        onKeyDown={handleFilterKeyDown}
        onChange={(event) => void model.dispatch('setQuery', { query: event.target.value })}
      />
    </div>
  );
}

/** 底栏：会选到什么（不能选时写原因）、取消、主按钮。 */
function Footer(props: { readonly model: PickerHandle; readonly state: PickerState }): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const display = useDisplayText();
  return (
    <footer className={styles.footer}>
      <span className={styles.summary}>{targetSummary(state.target, text, display)}</span>
      <Button onClick={() => void model.dispatch('cancel', {})}>{text.cancel}</Button>
      <Button
        variant={PRIMARY}
        disabled={state.target.blocker !== undefined}
        onClick={() => void model.dispatch('confirm', {})}
      >
        {display(state.options.confirmLabel)}
      </Button>
    </footer>
  );
}

/** 文件选择器的最简测试视图：标题、工具栏、目录内容、底栏。 */
export function PickerTestView(props: ViewProps<PickerHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = useText(messages);
  const display = useDisplayText();
  const notice = listingNotice(state, text);
  return (
    <div className={styles.picker}>
      <header className={styles.header}>
        <h2 className={styles.title}>{display(state.options.title)}</h2>
        {state.options.subtitle === undefined ? null : (
          <span className={styles.subtitle}>{display(state.options.subtitle)}</span>
        )}
      </header>
      <Toolbar model={model} state={state} />
      {notice === undefined ? null : (
        <div role={STATUS_ROLE} className={styles.notice}>
          {notice}
        </div>
      )}
      <RowList model={model} state={state} />
      <Footer model={model} state={state} />
    </div>
  );
}
