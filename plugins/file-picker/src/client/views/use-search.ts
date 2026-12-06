// 搜索框两用：打字停 120 ms 才问后台（其他位置、打的路径），↑↓ 在结果里选，↩ 打开，Tab 补全路径，⌘⇧G 填当前目录
import { formatMessage } from '@openatelier/sdk';
import { useEffect, useLayoutEffect, useState, type KeyboardEvent } from 'react';
import { pickerKeyCommand, searchKeyCommand, type SearchCommand } from '../models/key-table.ts';
import { goToFolderText, isPathInput } from '../models/path-input.ts';
import { pathContextOf } from '../models/picker-search.ts';
import type { RowActions } from './list-view.tsx';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { resultItemsOf, type ResultItem } from './search-results.tsx';

// 照界面设计第 7 节：别处的模糊匹配打字停 120 ms 才问
const LOOKUP_DELAY_MS = 120;

/** `useSearch` 要的：模型和状态、提示、行的动作、搜索框和怎么回到目录内容。 */
interface SearchSetup extends PickerViewProps {
  readonly actions: RowActions;
  readonly showToast: (message: string) => void;
  readonly searchInput: HTMLInputElement | null;
  readonly focusContent: () => void;
}

/** 打字停 120 ms 才问后台：别处的目录、打的路径。后发的由模型取消先发的。 */
function useLookupsWhileTyping(model: PickerViewProps['model'], query: string): void {
  useEffect(() => {
    if (query.trim() === '') {
      return undefined;
    }
    const timer = setTimeout(() => {
      void model.dispatch('suggest', { input: query });
      void model.dispatch('lookUpPath', { input: query });
    }, LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [model, query]);
}

/** 每要一次（`request` 加一），就聚焦搜索框、光标放到最后；在搜索框换了字以后才做，这时框里已经是新字。 */
function useCaretAtEnd(searchInput: HTMLInputElement | null, request: number): void {
  useLayoutEffect(() => {
    if (request === 0 || searchInput === null) {
      return;
    }
    searchInput.focus({ preventScroll: true });
    searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
  }, [request, searchInput]);
}

/** 执行一条搜索框里的键：`Esc` 有字先清空、没字回到列表；Tab 补全；↑↓ 选；↩ 打开选中的，没选时前往路径或打开第一个。 */
function runSearchCommand(
  command: SearchCommand,
  context: SearchSetup & {
    readonly activeIndex: number;
    readonly setActiveIndex: (index: number) => void;
    readonly openResult: (item: ResultItem) => void;
    readonly goToTyped: () => void;
  },
): void {
  const { model, state, activeIndex } = context;
  const { query } = state;
  const items = resultItemsOf(state);
  if (command.kind === 'leaveSearch') {
    if (query === '') {
      context.focusContent();
      return;
    }
    void model.dispatch('setQuery', { query: '' });
    return;
  }
  if (command.kind === 'completePath') {
    void model.dispatch('completePath', { input: query });
    return;
  }
  if (command.kind === 'moveResult') {
    context.setActiveIndex(Math.max(-1, Math.min(items.length - 1, activeIndex + command.delta)));
    return;
  }
  if (activeIndex < 0 && isPathInput(query.trim())) {
    context.goToTyped();
    return;
  }
  const chosen = items[Math.max(0, activeIndex)];
  if (chosen !== undefined) {
    context.openResult(chosen);
  }
}

/** 搜索框和搜索结果的交互。 */
export function useSearch(setup: SearchSetup) {
  const { model, state, actions, showToast } = setup;
  const { text } = useTextContext();
  const { query } = state;
  // 结果里选中的是第几个，跟着搜索词：词变了就回到「还没选」
  const [active, setActive] = useState({ query: '', index: -1 });
  const activeIndex = active.query === query ? active.index : -1;
  const [caretRequest, setCaretRequest] = useState(0);
  useLookupsWhileTyping(model, query);
  useCaretAtEnd(setup.searchInput, caretRequest);
  // 打开结果、前往路径以后回到目录内容，方向键接着能用
  const openResult = (item: ResultItem): void => {
    if (item.kind === 'here') {
      actions.open(item.row);
      return;
    }
    const path = item.kind === 'elsewhere' ? item.suggestion.path : item.child.path;
    void model.dispatch('enter', { path });
    setup.focusContent();
  };
  const goToTyped = (): void => {
    void model.dispatch('goToPath', { input: query.trim() }).then(({ status }) => {
      if (status === 'not-found') {
        showToast(formatMessage(text.pathNotFound, { path: query.trim() }));
        return;
      }
      setup.focusContent();
    });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const command = searchKeyCommand(event, { isPathInput: isPathInput(query.trim()) });
    if (command === undefined) {
      // 前往文件夹在搜索框里也能按：改到一半想从当前目录重新来
      const pickerCommand = pickerKeyCommand(event, { view: state.view, mode: state.options.mode });
      if (pickerCommand?.kind === 'goToFolder') {
        event.preventDefault();
        goToFolder();
      }
      return;
    }
    event.preventDefault();
    const setActiveIndex = (index: number): void => setActive({ query, index });
    runSearchCommand(command, { ...setup, activeIndex, setActiveIndex, openResult, goToTyped });
  };
  /** `⌘⇧G`：搜索框里填上当前目录的显示写法加一个分隔符，光标放在最后，接着改。 */
  const goToFolder = (): void => {
    const paths = pathContextOf(state.places);
    const { path } = state.listing;
    if (path === null || paths === null) {
      return;
    }
    const folderText = goToFolderText(path, paths.home, paths.style);
    void model
      .dispatch('setQuery', { query: folderText })
      .then(() => setCaretRequest((count) => count + 1));
  };
  return { activeIndex, openResult, onKeyDown, goToFolder };
}
