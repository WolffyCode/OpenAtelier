import { notificationsContract } from '@openatelier/sdk';
import type { SettingsColumn, SettingsPageState } from '@openatelier/client-core';
import type { CardId, SettingsCardWidth, SettingsDestination } from '@openatelier/sdk';
import { joinClassNames, useElementSize, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useDeckWheel } from './wheel-owner.ts';
import { messages } from '../messages.ts';
import { useSettingsState } from './settings-hooks.ts';
import { handleArrowKey } from './card-navigation.ts';
import { SettingsColumnView } from './settings-card.tsx';
import { layoutColumns, NAV_WIDTH, RESULTS_WIDTHS, type ColumnBox } from './settings-geometry.ts';
import { useEscapeToStepOut, useSettingsScopes } from './settings-keys.ts';
import { SettingsNav } from './settings-nav.tsx';
import { SettingsResults } from './settings-results.tsx';
import { SettingsStatusBar } from './settings-status.tsx';
import styles from './settings.module.css';
import { focusLastColumn, revealFocusedColumn, useArrivals, widthsOf } from './use-arrivals.ts';
import { useSettingsSearch, type SettingsSearchSession } from './use-settings-search.ts';
import { useSettingsUiStore } from './settings-ui-store.ts';
import { useSettingsRuntime } from './settings-runtime.ts';
import { useShellService } from '../shell-service.ts';

const REGION_ROLE = 'region';

function columnKey(column: SettingsColumn): string {
  return column.cards.map((card) => card.id).join(' ');
}

function moveByArrows(
  event: KeyboardEvent<HTMLElement>,
  widths: readonly SettingsCardWidth[],
): void {
  const isPlainKey = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if (isPlainKey && !event.defaultPrevented && handleArrowKey(event.key, event.target)) {
    event.preventDefault();
    revealFocusedColumn(event.currentTarget, widths);
  }
}

/** 一排卡：左边第一张是搜索和页签，后面是这个页签开着的卡，搜索时换成结果。`boxes` 是后面各列排在哪、多宽。 */
function SettingsDeck(props: {
  readonly deckRef: RefObject<HTMLDivElement | null>;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly state: SettingsPageState;
  readonly search: SettingsSearchSession;
  readonly boxes: readonly ColumnBox[];
  readonly onSelectTab: (tabId: string) => void;
}): ReactNode {
  const { state, search, boxes } = props;
  const [focusedCardId, setFocusedCardId] = useState<CardId | null>(null);
  // 第一张卡底下压着别的卡时，右边画一道影子
  const [isCovering, setIsCovering] = useState(false);
  return (
    <div
      ref={props.deckRef}
      className={styles.deck}
      onScroll={(event) => setIsCovering(event.currentTarget.scrollLeft > 0)}
      onKeyDown={(event) =>
        moveByArrows(event, search.isSearching ? RESULTS_WIDTHS : widthsOf(state))
      }
    >
      <div
        className={styles.navColumn}
        style={{ width: NAV_WIDTH }}
        data-covering={isCovering}
        data-settings-column
      >
        <SettingsNav
          activeTabId={state.activeTabId}
          search={search}
          inputRef={props.searchRef}
          onSearchKeyDown={search.handleKeyDown}
          onSelect={props.onSelectTab}
        />
      </div>
      {search.isSearching ? (
        <SettingsResults {...search} width={boxes[0]?.width ?? 0} onGo={search.go} />
      ) : (
        state.columns.map((column, index) => (
          <SettingsColumnView
            key={columnKey(column)}
            column={column}
            width={boxes[index]?.width ?? 0}
            focusedCardId={focusedCardId}
            onFocus={setFocusedCardId}
          />
        ))
      )}
    </div>
  );
}

/** 最右边那列换了以后焦点怎么办：`always` 一定跟过去，`if-lost` 原来有焦点的东西没了才跟过去。 */
type FocusFollowing = 'always' | 'if-lost';

/** 等界面换好了再挪焦点；返回的函数在换之前调。 */
function useFocusFollowing(
  deckRef: RefObject<HTMLDivElement | null>,
): (following: FocusFollowing) => void {
  // 每次都是新对象：连着收两张也各挪一次
  const [request, setRequest] = useState<{ readonly following: FocusFollowing } | null>(null);
  useEffect(() => {
    const isLost = document.activeElement === document.body;
    const shouldFollow = request?.following === 'always' || isLost;
    if (request !== null && shouldFollow && deckRef.current !== null) {
      focusLastColumn(deckRef.current);
    }
  }, [deckRef, request]);
  return useCallback((following) => setRequest({ following }), []);
}

/** Esc 从里往外退一步：先清搜索，再收最右边那张后来点开的卡，都没有就离开设置。 */
function useStepOut(
  search: SettingsSearchSession,
  followFocus: (following: FocusFollowing) => void,
): void {
  const runtime = useSettingsRuntime();
  const { query, setQuery } = search;
  useEscapeToStepOut(() => {
    if (query !== '') {
      setQuery('');
      return;
    }
    if (runtime.settings.closeLastCard()) {
      followFocus('if-lost');
    } else {
      runtime.settings.close();
    }
  });
}

/** 用键盘打开的设置，光标直接放进搜索框；点图标打开的不动。 */
function useSearchFocusOnEntry(focusSearch: () => void): void {
  const ui = useSettingsUiStore();
  useEffect(() => {
    const { isSearchExpected, forgetSearch } = ui.getState();
    if (isSearchExpected) {
      focusSearch();
      forgetSearch();
    }
  }, [ui, focusSearch]);
}

/**
 * 设置页（需求 0048）：一排固定的卡，后面的由页签的提供方摆，点一项往右开下一张。
 * 跟画布一样占外壳网格里的两格：中间那一块和状态栏。
 */
export function SettingsPage(props: {
  readonly areaClassName: string | undefined;
  readonly statusClassName: string | undefined;
}): ReactNode {
  const runtime = useSettingsRuntime();
  const text = useText(messages);
  const { reportFailure } = useShellService(notificationsContract);
  const state = useSettingsState();
  const deckRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { width: viewWidth } = useElementSize(deckRef);
  const openTab = (tabId: string, destination?: SettingsDestination): void => {
    runtime.settings.open(tabId, destination).catch(reportFailure);
  };
  const followFocus = useFocusFollowing(deckRef);
  const search = useSettingsSearch((tabId, destination) => {
    openTab(tabId, destination);
    followFocus('always');
  });
  const { boxes } = layoutColumns(search.isSearching ? RESULTS_WIDTHS : widthsOf(state), viewWidth);
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);
  useDeckWheel(deckRef);
  useArrivals(deckRef, state);
  useSettingsScopes(focusSearch);
  useSearchFocusOnEntry(focusSearch);
  useStepOut(search, followFocus);
  const selectTab = (tabId: string): void => {
    search.setQuery('');
    openTab(tabId);
  };
  return (
    <>
      <div
        role={REGION_ROLE}
        aria-label={text.settings}
        className={joinClassNames(styles.area, props.areaClassName)}
      >
        <SettingsDeck
          deckRef={deckRef}
          searchRef={searchRef}
          state={state}
          search={search}
          boxes={boxes}
          onSelectTab={selectTab}
        />
      </div>
      <SettingsStatusBar
        className={props.statusClassName}
        state={state}
        isSearching={search.isSearching}
        viewWidth={viewWidth}
        deckRef={deckRef}
      />
    </>
  );
}
