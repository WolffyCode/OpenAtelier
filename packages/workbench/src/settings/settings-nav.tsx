import type { SettingsTabGroup } from '@openatelier/client-core';
import type { SettingsTabDefinition } from '@openatelier/sdk';
import {
  cardColorValue,
  Icon,
  IconButton,
  joinClassNames,
  KeyCap,
  subtleScrollbar,
  useDisplayText,
  useText,
} from '@openatelier/ui';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { messages } from '../messages.ts';
import { useSettingsTabBadge, useSettingsTabs } from './settings-hooks.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { SETTINGS_COMMANDS } from './settings-commands.ts';
import styles from './settings.module.css';
import { TILE_ICON } from '../icon-variants.ts';

const PLAIN_BUTTON = 'button';
const IMAGE_ROLE = 'img';
const TEXT_INPUT = 'text';
const SEARCH_ICON = 'search';
const CLEAR_ICON = 'x';
const SEARCH_ICON_SIZE = 14;
const CLEAR_ICON_SIZE = 12;
const TAB_ICON_SIZE = 13;
const SYSTEM: SettingsTabGroup = 'system';
const COMPONENT: SettingsTabGroup = 'component';

/** 搜索的现状，左边第一张卡和结果卡都看它。 */
export interface SettingsSearch {
  readonly query: string;
  readonly isSearching: boolean;
  /** 每个页签命中几项；不在里面的是 0。 */
  readonly hitCounts: ReadonlyMap<string, number>;
  readonly setQuery: (query: string) => void;
}

function SearchBox(props: {
  readonly search: SettingsSearch;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}): ReactNode {
  const { search, inputRef } = props;
  const text = useText(messages);
  const shortcutLabel = useShellShortcutLabel(SETTINGS_COMMANDS.searchSettings);
  const clear = (): void => {
    search.setQuery('');
    inputRef.current?.focus();
  };
  return (
    <label className={styles.search}>
      <Icon name={SEARCH_ICON} size={SEARCH_ICON_SIZE} />
      <input
        ref={inputRef}
        type={TEXT_INPUT}
        aria-label={text.searchSettings}
        placeholder={text.searchSettings}
        spellCheck={false}
        value={search.query}
        onChange={(event) => search.setQuery(event.target.value)}
        onKeyDown={props.onKeyDown}
      />
      {search.query === '' ? null : (
        <IconButton
          icon={CLEAR_ICON}
          iconSize={CLEAR_ICON_SIZE}
          label={text.clearSearch}
          className={styles.clearSearch}
          onClick={clear}
        />
      )}
      {search.query === '' && shortcutLabel !== undefined ? <KeyCap>{shortcutLabel}</KeyCap> : null}
    </label>
  );
}

function TabButton(props: {
  readonly tab: SettingsTabDefinition;
  readonly isCurrent: boolean;
  readonly search: SettingsSearch;
  readonly onSelect: (tabId: string) => void;
}): ReactNode {
  const { tab, search } = props;
  const display = useDisplayText();
  const hitCount = search.hitCounts.get(tab.id) ?? 0;
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.tab}
      aria-current={props.isCurrent && !search.isSearching}
      data-dimmed={search.isSearching && hitCount === 0}
      data-select-on-arrow
      onClick={() => props.onSelect(tab.id)}
    >
      <span className={styles.tabTile} style={{ backgroundColor: cardColorValue(tab.color) }}>
        <Icon name={tab.icon} size={TAB_ICON_SIZE} variant={TILE_ICON} />
      </span>
      <span className={styles.tabTitle}>{display(tab.title)}</span>
      {search.isSearching ? <HitCount count={hitCount} /> : <TabBadge tabId={tab.id} />}
    </button>
  );
}

function HitCount(props: { readonly count: number }): ReactNode {
  return props.count === 0 ? null : <span className={styles.hitCount}>{props.count}</span>;
}

/** 页签内容那边给的角标（需求 0235）：数字，或者红点；搜索时让给命中数。 */
function TabBadge(props: { readonly tabId: string }): ReactNode {
  const badge = useSettingsTabBadge(props.tabId);
  const text = useText(messages);
  if (badge === null) {
    return null;
  }
  if (badge === 'alert') {
    return (
      <span className={styles.alertBadge} role={IMAGE_ROLE} aria-label={text.settingsTabAlert} />
    );
  }
  return <span className={styles.countBadge}>{badge}</span>;
}

/** 左边第一张卡：搜索框，和分成系统、组件两组的页签。 */
export function SettingsNav(props: {
  readonly activeTabId: string | null;
  readonly search: SettingsSearch;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly onSelect: (tabId: string) => void;
}): ReactNode {
  const { activeTabId, search, onSelect } = props;
  const text = useText(messages);
  const systemTabs = useSettingsTabs(SYSTEM);
  const componentTabs = useSettingsTabs(COMPONENT);
  const buttonOf = (tab: SettingsTabDefinition): ReactNode => (
    <TabButton
      key={tab.id}
      tab={tab}
      isCurrent={tab.id === activeTabId}
      search={search}
      onSelect={onSelect}
    />
  );
  return (
    <div className={styles.navCard}>
      <SearchBox search={search} inputRef={props.inputRef} onKeyDown={props.onSearchKeyDown} />
      <nav className={joinClassNames(styles.tabs, subtleScrollbar)} aria-label={text.settingsTabs}>
        <h2 className={styles.groupTitle}>{text.systemSettings}</h2>
        {systemTabs.map(buttonOf)}
        <h2 className={styles.groupTitle}>{text.componentSettings}</h2>
        {componentTabs.length === 0 ? (
          <p className={styles.emptyGroup}>{text.noComponentSettings}</p>
        ) : (
          componentTabs.map(buttonOf)
        )}
      </nav>
    </div>
  );
}
