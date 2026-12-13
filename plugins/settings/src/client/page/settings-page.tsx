import { useDisplayText, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { SettingsLayer, SettingsPageState } from '../registry/settings-page.ts';
import { messages } from './messages.ts';
import { SettingsBreadcrumb } from './settings-breadcrumb.tsx';
import { useSettingsState } from './settings-hooks.ts';
import {
  useEscapeToStepOut,
  useMouseBack,
  useSettingsScopes,
  useSwipeBack,
} from './settings-keys.ts';
import { SettingsLayers } from './settings-layers.tsx';
import { SettingsNav } from './settings-nav.tsx';
import { SettingsOverview } from './settings-overview.tsx';
import { SettingsResults } from './settings-results.tsx';
import { useSettingsRuntime } from './settings-runtime.ts';
import { useSettingsSearch, type SettingsSearchSession } from './use-settings-search.ts';
import styles from './settings.module.css';

const REGION_ROLE = 'region';
const FLASH_MS = 1400;

/** 本机 host 还没连上：主机组的页画「本机连不上」。 */
function useIsHostMissing(): boolean {
  const { host } = useSettingsRuntime();
  const subscribe = useCallback((listener: () => void) => host.subscribe(listener), [host]);
  return useSyncExternalStore(subscribe, () => host.current() === null);
}

/** 用键盘打开的设置，光标直接放进搜索框；点齿轮打开的不动。 */
function useSearchFocusOnEntry(focusSearch: () => void): void {
  const { ui } = useSettingsRuntime();
  useEffect(() => {
    if (ui.takeSearchExpectation()) {
      focusSearch();
    }
  }, [ui, focusSearch]);
}

/** 从一页退回组的总览页：焦点落在刚才那一页的那一行，那一行亮一下。 */
function useOverviewReturnFocus(state: SettingsPageState): void {
  const lastPage = useRef<string | null>(null);
  useLayoutEffect(() => {
    const { where } = state;
    if (where.kind === 'page') {
      lastPage.current = where.pageId;
      return;
    }
    const pageId = lastPage.current;
    lastPage.current = null;
    const row =
      pageId === null ? null : document.querySelector<HTMLElement>(`[data-page-row="${pageId}"]`);
    if (row !== null) {
      row.focus({ preventScroll: true });
      row.setAttribute('data-flash', '');
      window.setTimeout(() => row.removeAttribute('data-flash'), FLASH_MS);
    }
  }, [state]);
}

/**
 * 返回（需求 0270）：Esc 从里往外退一步（搜索 → 上一层 → 组的总览页 → 关上）；⌘[、侧键、双指往右滑回上一层，搜索时清掉搜索；
 * ⌘[ 在总览页让目录条晃一下，侧键、双指在总览页不做事。
 */
function useBackActions(search: SettingsSearchSession): {
  readonly stepOut: () => void;
  readonly backByKey: () => void;
  readonly backByPointer: () => void;
  readonly shakeCount: number;
} {
  const { page } = useSettingsRuntime();
  const [shakeCount, setShakeCount] = useState(0);
  const { isSearching, setQuery } = search;
  const backByPointer = useCallback(() => {
    if (isSearching) {
      setQuery('');
      return;
    }
    page.back();
  }, [page, isSearching, setQuery]);
  const backByKey = useCallback(() => {
    if (isSearching) {
      setQuery('');
    } else if (!page.back()) {
      setShakeCount((count) => count + 1);
    }
  }, [page, isSearching, setQuery]);
  const stepOut = useCallback(() => {
    if (search.query !== '') {
      setQuery('');
    } else if (!page.back()) {
      page.close();
    }
  }, [page, search.query, setQuery]);
  return { stepOut, backByKey, backByPointer, shakeCount };
}

function MainArea(props: {
  readonly state: SettingsPageState;
  readonly search: SettingsSearchSession;
}): ReactNode {
  const { state, search } = props;
  const { registry } = useSettingsRuntime();
  const display = useDisplayText();
  const isHostGone = useIsHostMissing();
  const isHostMissing = useCallback(
    (layer: SettingsLayer) => isHostGone && registry.groupOf(layer.entryId ?? layer.id) === 'host',
    [isHostGone, registry],
  );
  if (search.isSearching) {
    return <SettingsResults {...search} onGo={search.go} />;
  }
  if (state.where.kind === 'overview') {
    const withdrawn = state.withdrawn === null ? null : display(state.withdrawn);
    return <SettingsOverview group={state.where.group} withdrawn={withdrawn} />;
  }
  return <SettingsLayers state={state} isHostMissing={isHostMissing} />;
}

/**
 * 设置（需求 0048、0270）：左栏三组的树，右边顶上目录条、下面一次一层。面板容器、从齿轮长出来归 `settings-panel`。
 */
export function SettingsPage(): ReactNode {
  const { page } = useSettingsRuntime();
  const text = useText(messages);
  const state = useSettingsState();
  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const search = useSettingsSearch();
  const { stepOut, backByKey, backByPointer, shakeCount } = useBackActions(search);
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);
  useSettingsScopes({ focusSearch, back: backByKey });
  useSearchFocusOnEntry(focusSearch);
  useEscapeToStepOut(stepOut);
  useMouseBack(rootRef, backByPointer);
  useSwipeBack(mainRef, {
    isEnabled: search.isSearching || state.where.kind === 'page',
    back: backByPointer,
  });
  useOverviewReturnFocus(state);
  const onCrumbBack = (depth: number): void => {
    search.setQuery('');
    page.backTo(depth);
  };
  return (
    <div ref={rootRef} role={REGION_ROLE} aria-label={text.settings} className={styles.settings}>
      <SettingsNav
        state={state}
        search={search}
        inputRef={searchRef}
        onSearchKeyDown={search.handleKeyDown}
      />
      <div ref={mainRef} className={styles.main}>
        <SettingsBreadcrumb
          state={state}
          search={
            search.isSearching ? { query: search.query.trim(), hitCount: search.hits.length } : null
          }
          shakeCount={shakeCount}
          onBack={onCrumbBack}
        />
        <MainArea state={state} search={search} />
      </div>
    </div>
  );
}
