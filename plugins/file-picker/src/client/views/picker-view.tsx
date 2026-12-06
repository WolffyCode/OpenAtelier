// 文件选择器的界面（需求 0042）：标题行、左栏、工具栏、按看法画的目录内容、路径栏、底栏。键盘照 0028 的键盘表，
// 选择器开着时它是弹出层，键全归它；外壳占用的键照样被外壳截下
import { formatMessage } from '@openatelier/sdk';
import { useDisplayText, useModelState, type ViewProps } from '@openatelier/ui';
import { useLayoutEffect, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { pickerKeyCommand, type PickerCommand } from '../models/key-table.ts';
import type { PickerState } from '../models/picker-session.ts';
import { LIST_ROW_HEIGHT } from '../models/visible-range.ts';
import { ColumnsView } from './columns-view.tsx';
import { IconsView } from './icons-view.tsx';
import { ListView, type RowActions } from './list-view.tsx';
import { EmptyMessage, FailureMessage, ReadingBanner, Skeleton } from './listing-states.tsx';
import { NewFolderInput, useNewFolder } from './new-folder.tsx';
import { PathBar } from './path-bar.tsx';
import { PickerFooter } from './picker-footer.tsx';
import {
  useRowActions,
  useTextContext,
  useToast,
  type PickerHandle,
  type PickerViewProps,
} from './picker-hooks.ts';
import { Glyph, GLYPH } from './picker-icons.tsx';
import { PickerSidebar } from './picker-sidebar.tsx';
import { PickerToolbar } from './picker-toolbar.tsx';
import { SearchResults } from './search-results.tsx';
import { useSearch } from './use-search.ts';
import styles from './picker.module.css';

const TOAST_ROLE = 'status';
// 照界面设计第 3 节：连了两台以上才在标题行写现在读的是哪台
const MIN_HOSTS_TO_NAME = 2;

/** 按键要用到的：模型、状态、图标视图一行几格、怎么聚焦搜索框、怎么给提示、按键的时刻。 */
interface KeyContext extends PickerViewProps {
  readonly gridColumns: number;
  readonly focusSearch: () => void;
  readonly goToFolder: () => void;
  readonly startNewFolder: () => void;
  readonly actions: RowActions;
  readonly at: number;
}

type CommandHandler = (command: PickerCommand, context: KeyContext) => boolean;

function run(
  command: 'expand' | 'collapse' | 'enterColumn' | 'leaveColumn' | 'confirm' | 'goUp' | 'goHome',
): CommandHandler {
  return (_command, context) => {
    void context.model.dispatch(command, {});
    return true;
  };
}

/** 打开焦点所在的一项，跟双击一样（没权限的目录只给提示）。 */
function openFocused(context: KeyContext): boolean {
  const { state } = context;
  const row = state.rows.find((each) => each.entry.path === state.selection.focus);
  if (row !== undefined) {
    context.actions.open(row);
  }
  return true;
}

/** `Esc`：先清搜索词，再取消多选；都没有时不处理，交给弹层关掉选择器。 */
function escape(context: KeyContext): boolean {
  const { model, state } = context;
  if (state.query !== '') {
    void model.dispatch('setQuery', { query: '' });
    return true;
  }
  if (state.selection.selected.size > 1) {
    void model.dispatch('clearSelection', {});
    return true;
  }
  return false;
}

const HANDLERS: Readonly<Record<PickerCommand['kind'], CommandHandler>> = {
  move: (command, context) => {
    if (command.kind !== 'move') {
      return false;
    }
    const step = command.step === 'row' ? context.gridColumns : 1;
    void context.model.dispatch('moveFocus', {
      delta: command.delta * step,
      isExtending: command.isExtending,
    });
    return true;
  },
  expand: run('expand'),
  collapse: run('collapse'),
  enterColumn: run('enterColumn'),
  leaveColumn: run('leaveColumn'),
  open: (_command, context) => openFocused(context),
  confirm: run('confirm'),
  goUp: run('goUp'),
  goHome: run('goHome'),
  goToFolder: (_command, context) => {
    context.goToFolder();
    return true;
  },
  newFolder: (_command, context) => {
    context.startNewFolder();
    return true;
  },
  focusSearch: (_command, context) => {
    context.focusSearch();
    return true;
  },
  toggleHidden: (_command, { model, state }) => {
    void model.dispatch('setShowHidden', { shouldShowHidden: !state.shouldShowHidden });
    return true;
  },
  escape: (_command, context) => escape(context),
  setView: (command, { model }) => {
    if (command.kind === 'setView') {
      void model.dispatch('setView', { view: command.view });
    }
    return true;
  },
  typeAhead: (command, { model, at }) => {
    if (command.kind === 'typeAhead') {
      void model.dispatch('typeAhead', { key: command.key, at });
    }
    return true;
  },
};

/** 焦点在目录内容上时的按键。 */
function handleContentKey(event: KeyboardEvent, context: KeyContext): void {
  const command = pickerKeyCommand(event, {
    view: context.state.view,
    mode: context.state.options.mode,
  });
  if (command !== undefined && HANDLERS[command.kind](command, context)) {
    event.preventDefault();
  }
}

function Header(props: { readonly state: PickerState }): ReactNode {
  const { state } = props;
  const display = useDisplayText();
  const { text } = useTextContext();
  const host = state.hosts.find((each) => each.hostId === state.hostId);
  const isNamingHost = state.hosts.length >= MIN_HOSTS_TO_NAME && host !== undefined;
  return (
    <header className={styles.header}>
      <h2 className={styles.title}>{display(state.options.title)}</h2>
      {state.options.subtitle === undefined ? null : (
        <span className={styles.subtitle}>{display(state.options.subtitle)}</span>
      )}
      {isNamingHost ? (
        <span className={styles.hostChip}>
          <Glyph name={host.isLocal ? GLYPH.laptop : GLYPH.desktop} />
          {formatMessage(text.hostChip, {
            name: host.hostId,
            where: host.isLocal ? text.localHost : text.remoteHost,
          })}
        </span>
      ) : null}
    </header>
  );
}

/** 按看法画目录内容。 */
interface ContentProps extends PickerViewProps {
  readonly actions: RowActions;
  readonly onColumnsChange: (columns: number) => void;
  readonly newFolder: ReactNode | undefined;
  readonly search: ReturnType<typeof useSearch>;
}

function ChosenView(props: ContentProps): ReactNode {
  const { model, state, actions } = props;
  if (state.view === 'icons') {
    return (
      <IconsView
        model={model}
        state={state}
        actions={actions}
        onColumnsChange={props.onColumnsChange}
        newFolder={props.newFolder}
      />
    );
  }
  if (state.view === 'columns') {
    return <ColumnsView model={model} state={state} actions={actions} />;
  }
  return <ListView model={model} state={state} actions={actions} newFolder={props.newFolder} />;
}

function ContentView(props: ContentProps): ReactNode {
  const { state } = props;
  if (state.listing.status === 'failed') {
    return <FailureMessage model={props.model} state={state} />;
  }
  if (state.query.trim() !== '') {
    return (
      <SearchResults
        model={props.model}
        state={state}
        activeIndex={props.search.activeIndex}
        onOpen={props.search.openResult}
      />
    );
  }
  return (
    <>
      <ChosenView {...props} />
      {state.rows.length === 0 ? (
        <Skeleton listing={state.listing} top={state.view === 'list' ? LIST_ROW_HEIGHT : 0} />
      ) : null}
      <EmptyMessage state={state} />
    </>
  );
}

/** 中间一栏：工具栏、「正在读」、目录内容（按键在这里）、路径栏。 */
function MainColumn(
  props: ContentProps & {
    readonly keyContext: KeyContext;
    readonly contentRef: Ref<HTMLDivElement>;
    readonly searchRef: Ref<HTMLInputElement>;
  },
): ReactNode {
  const { model, state, keyContext } = props;
  return (
    <div className={styles.main}>
      <PickerToolbar
        model={model}
        state={state}
        searchRef={props.searchRef}
        onSearchKeyDown={props.search.onKeyDown}
      />
      <ReadingBanner state={state} />
      <div
        ref={props.contentRef}
        tabIndex={-1}
        className={styles.content}
        onKeyDown={(event) => handleContentKey(event, { ...keyContext, at: event.timeStamp })}
      >
        <ContentView {...props} />
      </div>
      <PathBar model={model} state={state} />
    </div>
  );
}

/** 文件选择器的界面。打开时焦点在目录内容上，键盘马上能用。 */
export function PickerView(props: ViewProps<PickerHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const [toast, showToast] = useToast();
  const actions = useRowActions({ model, state, showToast });
  const [gridColumns, setGridColumns] = useState(1);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [searchInput, setSearchInput] = useState<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    content?.focus({ preventScroll: true });
  }, [content]);
  const focusContent = (): void => content?.focus({ preventScroll: true });
  const search = useSearch({ model, state, actions, showToast, searchInput, focusContent });
  const newFolder = useNewFolder({ model, state, showToast, focusContent });
  const keyContext: KeyContext = {
    model,
    state,
    gridColumns,
    actions,
    at: 0,
    focusSearch: () => searchInput?.focus({ preventScroll: true }),
    goToFolder: search.goToFolder,
    startNewFolder: newFolder.start,
  };
  const folderInput =
    newFolder.draft === null ? undefined : (
      <NewFolderInput initialName={newFolder.draft.name} onFinish={newFolder.finish} />
    );
  return (
    <div className={styles.picker}>
      <Header state={state} />
      <div className={styles.body}>
        <PickerSidebar model={model} state={state} />
        <MainColumn
          model={model}
          state={state}
          actions={actions}
          onColumnsChange={setGridColumns}
          newFolder={folderInput}
          search={search}
          keyContext={keyContext}
          contentRef={setContent}
          searchRef={setSearchInput}
        />
      </div>
      <PickerFooter model={model} state={state} onNewFolder={newFolder.start} />
      {toast === null ? null : (
        <div role={TOAST_ROLE} className={styles.toast}>
          {toast}
        </div>
      )}
    </div>
  );
}
