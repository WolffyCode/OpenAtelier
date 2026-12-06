import type { SettingsColumn, SettingsPageState } from '@openatelier/client-core';
import type { CardId, SettingsDestination } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useElementSize, useWheelToHorizontal } from '../canvas/canvas-hooks.ts';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useSettingsState } from '../runtime-hooks.ts';
import { useUiStore } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { handleArrowKey } from './card-navigation.ts';
import { SettingsColumnView } from './settings-card.tsx';
import { NAV_WIDTH } from './settings-geometry.ts';
import { useEscapeToStepOut, useSettingsScopes } from './settings-keys.ts';
import { SettingsNav } from './settings-nav.tsx';
import { SettingsResults } from './settings-results.tsx';
import { SettingsStatusBar } from './settings-status.tsx';
import styles from './settings.module.css';
import { keepFocusInDeck, useArrivals } from './use-arrivals.ts';
import { useSettingsSearch, type SettingsSearchSession } from './use-settings-search.ts';

const REGION_ROLE = 'region';

function columnKey(column: SettingsColumn): string {
  return column.cards.map((card) => card.id).join(' ');
}

function moveByArrows(event: KeyboardEvent<HTMLElement>): void {
  const isPlainKey = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if (isPlainKey && !event.defaultPrevented && handleArrowKey(event.key, event.target)) {
    event.preventDefault();
  }
}

/** 一排卡：左边第一张是搜索和页签，后面是这个页签开着的卡，搜索时换成结果。 */
function SettingsDeck(props: {
  readonly deckRef: RefObject<HTMLDivElement | null>;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly state: SettingsPageState;
  readonly search: SettingsSearchSession;
  readonly onSelectTab: (tabId: string) => void;
}): ReactNode {
  const { state, search } = props;
  const [focusedCardId, setFocusedCardId] = useState<CardId | null>(null);
  // 第一张卡底下压着别的卡时，右边画一道影子
  const [isCovering, setIsCovering] = useState(false);
  return (
    <div
      ref={props.deckRef}
      className={styles.deck}
      onScroll={(event) => setIsCovering(event.currentTarget.scrollLeft > 0)}
      onKeyDown={moveByArrows}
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
        <SettingsResults {...search} onGo={search.go} />
      ) : (
        state.columns.map((column) => (
          <SettingsColumnView
            key={columnKey(column)}
            column={column}
            focusedCardId={focusedCardId}
            onFocus={setFocusedCardId}
          />
        ))
      )}
    </div>
  );
}

/** Esc 从里往外退一步：先清搜索，再收最右边那张后来点开的卡，都没有就离开设置。 */
function useStepOut(
  deckRef: RefObject<HTMLDivElement | null>,
  search: SettingsSearchSession,
): void {
  const { runtime } = useWorkbench();
  const { query, setQuery } = search;
  // 收掉过几张：每收一张，等它从界面上没了再看焦点有没有跟着没
  const [closedCount, setClosedCount] = useState(0);
  useEffect(() => {
    if (closedCount > 0 && deckRef.current !== null) {
      keepFocusInDeck(deckRef.current);
    }
  }, [deckRef, closedCount]);
  useEscapeToStepOut(() => {
    if (query !== '') {
      setQuery('');
      return;
    }
    if (runtime.settings.closeLastCard()) {
      setClosedCount((count) => count + 1);
    } else {
      runtime.settings.close();
    }
  });
}

/** 用键盘打开的设置，光标直接放进搜索框；点图标打开的不动。 */
function useSearchFocusOnEntry(focusSearch: () => void): void {
  const ui = useUiStore();
  useEffect(() => {
    const { isSettingsSearchExpected, forgetSettingsSearch } = ui.getState();
    if (isSettingsSearchExpected) {
      focusSearch();
      forgetSettingsSearch();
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
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const reportFailure = useReportFailure();
  const state = useSettingsState();
  const deckRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { width: viewWidth } = useElementSize(deckRef);
  const openTab = (tabId: string, destination?: SettingsDestination): void => {
    runtime.settings.open(tabId, destination).catch(reportFailure);
  };
  const search = useSettingsSearch(openTab);
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);
  useWheelToHorizontal(deckRef, false);
  useArrivals(deckRef, state);
  useSettingsScopes(focusSearch);
  useSearchFocusOnEntry(focusSearch);
  useStepOut(deckRef, search);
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
