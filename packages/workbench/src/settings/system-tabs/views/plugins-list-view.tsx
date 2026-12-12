import type { DisplayText, MarketPlugin } from '@openatelier/protocol';
import { MARKET_CATEGORIES } from '@openatelier/protocol';
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  joinClassNames,
  SettingsNotice,
  subtleScrollbar,
  useIsOpenNext,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { NoticeAction, NoticeView } from '../models/plugin-notices.ts';
import {
  pluginsListViewOf,
  type DisplayOf,
  type InstalledFilters,
  type InstalledPage,
  type ListedCard,
  type MarketPage,
  type MarketStatusFilter,
  type PluginFilters,
  type PluginsListView as ListView,
} from '../models/plugin-pages.ts';
import { PLUGIN_DETAIL_KIND, type pluginsListModelOf } from '../models/plugins.ts';
import { PluginCard, type PluginCardHandlers } from './plugin-card.tsx';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type ListHandle = ModelHandleOf<ReturnType<typeof pluginsListModelOf>>;
type Text = ReturnType<typeof usePluginText>;

const PLAIN_BUTTON = 'button';
const SEARCH_INPUT = 'search';
const ROLE_STATUS = 'status';
const DANGER = 'danger';
const CLOSE_MARK = '×';
const MINUTE_MS = 60_000;
const KINDS = ['all', 'system', 'official', 'personal'] as const;
const INSTALLED_STATUSES = ['all', 'enabled', 'disabled', 'updates', 'problems'] as const;
const MARKET_STATUSES = ['all', 'not-installed', 'installed', 'updates'] as const;
const SORTS = ['updates-first', 'name'] as const;

const NOTICE_ACTION_KEYS = {
  details: 'actionDetails',
  logs: 'actionLogs',
  reload: 'actionReload',
  rollback: 'rollbackTo',
  update: 'actionUpdate',
  reinstall: 'actionReinstall',
  import: 'actionImport',
  'update-all': 'actionUpdateAll',
  check: 'actionCheckAgain',
} as const;

/** 顶上的一条提示：一句话、出路按钮、能关的带「×」。`nameOf` 取插件的名字，`now` 算「几分钟前」。 */
function NoticeLine(props: {
  readonly notice: NoticeView;
  readonly nameOf: (id: string) => DisplayText | undefined;
  readonly onAction: (action: NoticeAction) => void;
  readonly onDismiss: (noticeId: string) => void;
}): ReactNode {
  const { notice, nameOf, onAction, onDismiss } = props;
  const text = usePluginText();
  const now = useNow();
  const toneClass = { bad: styles.noticeBad, warn: styles.noticeWarn, info: undefined }[
    notice.tone
  ];
  const { id } = notice;
  return (
    <div
      className={joinClassNames(styles.notice, toneClass)}
      role={ROLE_STATUS}
      data-notice={notice.code}
    >
      <span className={styles.noticeText}>{text.notice(notice, nameOf, now)}</span>
      {notice.actions.map((action) => (
        <button
          key={action}
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => onAction(action)}
        >
          {formatMessage(text.texts[NOTICE_ACTION_KEYS[action]], { version: '' }).trim()}
        </button>
      ))}
      {id === undefined ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.close}
          aria-label={text.texts.dismiss}
          onClick={() => onDismiss(id)}
        >
          {CLOSE_MARK}
        </button>
      )}
    </div>
  );
}

/** 一排提示：列表卡顶上、详情里这个插件的都用它。 */
export function NoticeLines(props: {
  readonly notices: readonly NoticeView[];
  readonly nameOf: (id: string) => DisplayText | undefined;
  readonly onAction: (key: string, action: NoticeAction) => void;
  readonly onDismiss: (noticeId: string) => void;
}): ReactNode {
  const { nameOf, onAction, onDismiss } = props;
  return (
    <div className={styles.notices}>
      {props.notices.map((notice) => (
        <NoticeLine
          key={notice.key}
          notice={notice}
          nameOf={nameOf}
          onAction={(action) => onAction(notice.key, action)}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

function Select<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly Value[];
  readonly labelOf: (value: Value) => string;
  readonly onChange: (value: Value) => void;
}): ReactNode {
  const { options, onChange } = props;
  return (
    <select
      className={styles.select}
      aria-label={props.label}
      value={props.value}
      onChange={(event) => {
        const picked = options.find((option) => option === event.target.value);
        if (picked !== undefined) {
          onChange(picked);
        }
      }}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {props.labelOf(option)}
        </option>
      ))}
    </select>
  );
}

function CommonFilters<Status extends string>(props: {
  readonly filters: PluginFilters<Status>;
  readonly placeholder: string;
  readonly statuses: readonly Status[];
  readonly onChange: (filters: PluginFilters<Status>) => void;
  readonly children?: ReactNode;
}): ReactNode {
  const { filters, onChange } = props;
  const text = usePluginText();
  const categories = ['all', ...MARKET_CATEGORIES] as const;
  return (
    <div className={styles.filters}>
      <input
        className={styles.search}
        type={SEARCH_INPUT}
        aria-label={props.placeholder}
        placeholder={props.placeholder}
        value={filters.query}
        onChange={(event) => onChange({ ...filters, query: event.target.value })}
      />
      <Select
        label={text.texts.filterCategory}
        value={filters.category}
        options={categories}
        labelOf={(value) => text.pick(`category:${value}`, text.texts.categoryAll)}
        onChange={(category) => onChange({ ...filters, category })}
      />
      <Select
        label={text.texts.filterKind}
        value={filters.kind}
        options={KINDS}
        labelOf={(value) => text.pick(`kind:${value}`, text.texts.kindAll)}
        onChange={(kind) => onChange({ ...filters, kind })}
      />
      <Select
        label={text.texts.filterStatus}
        value={filters.status}
        options={props.statuses}
        labelOf={(value) => text.pick(`status:${value}`, value)}
        onChange={(status) => onChange({ ...filters, status })}
      />
      {props.children}
    </div>
  );
}

function handlersOf(model: ListHandle, id: string): PluginCardHandlers {
  return {
    onOpen: () => void model.dispatch('openDetail', { id }),
    onAction: () => void model.dispatch('runCardAction', { id }),
    onDismiss: () => void model.dispatch('dismissUninstalled', { id }),
    onConfirmDisable: () => void model.dispatch('confirmDisable', { id }),
    onCancelDisable: () => void model.dispatch('cancelDisable', {}),
  };
}

function CardGrid(props: {
  readonly cards: readonly ListedCard[];
  readonly model: ListHandle;
}): ReactNode {
  const { model } = props;
  const isOpenNext = useIsOpenNext();
  return (
    <div className={styles.grid}>
      {props.cards.map((card) => (
        <PluginCard
          key={card.id}
          card={card}
          isCurrent={isOpenNext(PLUGIN_DETAIL_KIND, { id: card.id })}
          handlers={handlersOf(model, card.id)}
        />
      ))}
    </div>
  );
}

function countText(text: Text, shown: number, total: number): string {
  return shown === total
    ? formatMessage(text.texts.countAll, { count: total })
    : formatMessage(text.texts.countFiltered, { shown, total });
}

function InstalledGroups(props: {
  readonly groups: InstalledPage['groups'];
  readonly model: ListHandle;
}): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.groups.map((group) => (
        <section
          key={group.kind}
          className={styles.group}
          aria-label={text.texts[`kind:${group.kind}`]}
        >
          <h3 className={styles.groupTitle}>
            {text.texts[`kind:${group.kind}`]}
            <span className={styles.groupCount}>
              {group.totalCount === null
                ? group.installedCount
                : formatMessage(text.texts.systemCount, {
                    installed: group.installedCount,
                    total: group.totalCount,
                  })}
            </span>
          </h3>
          <CardGrid cards={group.cards} model={props.model} />
        </section>
      ))}
    </>
  );
}

function InstalledPageView(props: {
  readonly page: InstalledPage;
  readonly filters: InstalledFilters;
  readonly model: ListHandle;
}): ReactNode {
  const { page, filters, model } = props;
  const text = usePluginText();
  return (
    <>
      <CommonFilters
        filters={filters}
        placeholder={text.texts.searchInstalled}
        statuses={INSTALLED_STATUSES}
        onChange={(next) => void model.dispatch('setInstalledFilters', { ...filters, ...next })}
      >
        <Select
          label={text.texts.filterSort}
          value={filters.sort}
          options={SORTS}
          labelOf={(value) => text.texts[`sort:${value}`]}
          onChange={(sort) => void model.dispatch('setInstalledFilters', { ...filters, sort })}
        />
        <span className={styles.muted}>{countText(text, page.shown, page.total)}</span>
      </CommonFilters>
      {page.attention.length === 0 ? null : (
        <section className={styles.group} aria-label={text.texts.attention}>
          <h3 className={styles.groupTitle}>
            {text.texts.attention}
            <span className={styles.groupCount}>
              {formatMessage(text.texts.attentionMore, { count: page.attentionCount })}
            </span>
          </h3>
          <CardGrid cards={page.attention} model={model} />
        </section>
      )}
      {page.isEmpty ? <p className={styles.empty}>{text.texts.noInstalled}</p> : null}
      <InstalledGroups groups={page.groups} model={model} />
      <div className={styles.note}>
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => void model.dispatch('openImport', {})}
        >
          {text.texts.importLocal}
        </button>
      </div>
    </>
  );
}

function MarketPageView(props: {
  readonly page: MarketPage;
  readonly filters: PluginFilters<MarketStatusFilter>;
  readonly model: ListHandle;
}): ReactNode {
  const { page, filters, model } = props;
  const text = usePluginText();
  return (
    <>
      <CommonFilters
        filters={filters}
        placeholder={text.texts.searchMarket}
        statuses={MARKET_STATUSES}
        onChange={(next) => void model.dispatch('setMarketFilters', next)}
      >
        <span className={styles.muted}>{countText(text, page.shown, page.total)}</span>
      </CommonFilters>
      {page.isPersonalNote ? (
        <div className={styles.note}>
          <span className={styles.noticeText}>{text.texts.personalNote}</span>
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('openImport', {})}
          >
            {text.texts.importLocal}
          </button>
        </div>
      ) : null}
      {page.isIndexMissing ? <p className={styles.empty}>{text.texts.indexMissing}</p> : null}
      {page.isNoneMatched ? <p className={styles.empty}>{text.texts.noneMatched}</p> : null}
      <section className={styles.group}>
        <CardGrid cards={page.cards} model={model} />
      </section>
    </>
  );
}

// 「几分钟前查过」要的此刻：每分钟换一次
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function TopBar(props: { readonly top: ListView['top']; readonly model: ListHandle }): ReactNode {
  const { top, model } = props;
  const text = usePluginText();
  const now = useNow();
  return (
    <div className={styles.top}>
      <div className={styles.segments}>
        {(['installed', 'market'] as const).map((each) => (
          <button
            key={each}
            type={PLAIN_BUTTON}
            className={styles.segment}
            aria-pressed={top.page === each}
            onClick={() => void model.dispatch('setPage', { page: each })}
          >
            {each === 'installed' ? text.texts.pageInstalled : text.texts.pageMarket}
          </button>
        ))}
      </div>
      <span className={styles.spacer} />
      <span className={styles.muted}>
        {top.isChecking ? text.texts.checking : text.checked(top.fetchedAt, now)}
      </span>
      <button
        type={PLAIN_BUTTON}
        className={styles.button}
        disabled={top.isChecking}
        onClick={() => void model.dispatch('check', {})}
      >
        {text.texts.checkUpdates}
      </button>
      {top.updateAllCount === 0 ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          disabled={!top.isUpdateAllEnabled}
          onClick={() => void model.dispatch('updateAll', {})}
        >
          {formatMessage(text.texts.updateAll, { count: top.updateAllCount })}
        </button>
      )}
      <button
        type={PLAIN_BUTTON}
        className={styles.button}
        onClick={() => void model.dispatch('openImport', {})}
      >
        {text.texts.importLocal}
      </button>
    </div>
  );
}

function useDisplayOf(text: Text): DisplayOf {
  const { display } = text;
  return useMemo(
    () => (plugin: MarketPlugin) => ({
      name: display(plugin.name),
      description: plugin.description === undefined ? '' : display(plugin.description),
    }),
    [display],
  );
}

/** 「插件」页签起始那张卡：顶上一条、提示、已安装和插件市场两页。 */
export function PluginsListView(props: ViewProps<ListHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const displayOf = useDisplayOf(text);
  const { list } = state.market;
  const view = useMemo(
    () => (list === undefined ? null : pluginsListViewOf({ ...state, list }, displayOf)),
    [state, list, displayOf],
  );
  if (list === undefined || view === null) {
    return <p className={styles.empty}>{text.texts['failure:UNAVAILABLE']}</p>;
  }
  const nameOf = (id: string) => list.plugins.find((plugin) => plugin.id === id)?.name;
  return (
    <div className={subtleScrollbar} data-plugins-page={view.top.page}>
      <TopBar top={view.top} model={model} />
      <NoticeLines
        notices={view.notices}
        nameOf={nameOf}
        onAction={(key, action) => void model.dispatch('runNoticeAction', { key, action })}
        onDismiss={(noticeId) => void model.dispatch('dismissNotice', { noticeId })}
      />
      {state.failure === null ? null : (
        <div className={styles.failure}>
          <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
        </div>
      )}
      {view.installed === null ? null : (
        <InstalledPageView page={view.installed} filters={state.installedFilters} model={model} />
      )}
      {view.market === null ? null : (
        <MarketPageView page={view.market} filters={state.marketFilters} model={model} />
      )}
    </div>
  );
}
