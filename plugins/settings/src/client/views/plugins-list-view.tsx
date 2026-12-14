import {
  formatMessage,
  type ModelHandleOf,
  type DisplayText,
  type MarketPlugin,
  MARKET_CATEGORIES,
} from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  SettingsNotice,
  subtleScrollbar,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { NoticeAction, NoticeView } from '../models/plugin-notices.ts';
import {
  pluginsListViewOf,
  type AttentionCard,
  type DisplayOf,
  type InstalledFilters,
  type InstalledPage,
  type ListedCard,
  type MarketPage,
  type MarketStatusFilter,
  type PluginFilters,
  type PluginsListView as ListView,
} from '../models/plugin-pages.ts';
import type { pluginsListModelOf } from '../models/plugins.ts';
import { MenuButton } from './menu-button.tsx';
import { CardFoot, iconOf, PluginCard, type PluginCardHandlers } from './plugin-card.tsx';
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
const RADIO_GROUP = 'radiogroup';
const RADIO = 'radio';
const IMG_ROLE = 'img';
const ROLE_BUTTON = 'button';
const INFO_ICON = 'info';
const INFO_ICON_SIZE = 12;
const ALERT_ICON = 'alert';
const FEATURE_ICON_SIZE = 30;
const OPEN_KEYS: ReadonlySet<string> = new Set(['Enter', ' ']);
const ADD_IMPORT = 'import';
const ADD_DEV = 'dev';
// 一组超过这么多张先收起，只露前面几张（设置稿第 4.4.3 节）
const FOLD_OVER = 16;
const FOLDED_SHOWN = 12;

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

/** 一排可点的小段（种类、状态，设置稿第 4.4.3 节第二行）：`countOf` 回个数的段后面写个数，回 null 的段不出，回 undefined 只写名字。 */
function Chips<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly Value[];
  readonly labelOf: (value: Value) => string;
  readonly countOf?: (value: Value) => number | null | undefined;
  readonly onChange: (value: Value) => void;
}): ReactNode {
  const { value, onChange, countOf } = props;
  const text = usePluginText();
  const shown = props.options.filter((option) => countOf?.(option) !== null);
  return (
    <span role={RADIO_GROUP} aria-label={props.label} className={styles.chips}>
      {shown.map((option) => {
        const count = countOf?.(option);
        const label = props.labelOf(option);
        return (
          <button
            key={option}
            type={PLAIN_BUTTON}
            role={RADIO}
            aria-checked={option === value}
            className={styles.chip}
            onClick={() => onChange(option)}
          >
            {count === undefined || count === null
              ? label
              : formatMessage(text.texts.statusWithCount, { status: label, count })}
          </button>
        );
      })}
    </span>
  );
}

/** 个数，后面一个 ⓘ，悬停说这一页列的是什么。 */
function CountLine(props: {
  readonly shown: number;
  readonly total: number;
  readonly info: string;
}): ReactNode {
  const text = usePluginText();
  return (
    <span className={styles.count}>
      {countText(text, props.shown, props.total)}
      <InfoMark info={props.info} />
    </span>
  );
}

function InfoMark(props: { readonly info: string }): ReactNode {
  return (
    <span className={styles.info} title={props.info} aria-label={props.info} role={IMG_ROLE}>
      <Icon name={INFO_ICON} size={INFO_ICON_SIZE} />
    </span>
  );
}

// 第一行：找、分类，已安装另有排序（放在 children）
function SearchRow<Status extends string>(props: {
  readonly filters: PluginFilters<Status>;
  readonly placeholder: string;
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
      {props.children}
    </div>
  );
}

// 第二行：种类、状态两排小段，个数和 ⓘ
function ChipRow<Status extends string>(props: {
  readonly filters: PluginFilters<Status>;
  readonly statuses: readonly Status[];
  readonly countOf: (status: Status) => number | null | undefined;
  readonly onChange: (filters: PluginFilters<Status>) => void;
  readonly children: ReactNode;
}): ReactNode {
  const { filters, onChange } = props;
  const text = usePluginText();
  return (
    <div className={styles.filters}>
      <Chips
        label={text.texts.filterKind}
        value={filters.kind}
        options={KINDS}
        labelOf={(value) => text.pick(`kind:${value}`, text.texts.kindAll)}
        onChange={(kind) => onChange({ ...filters, kind })}
      />
      <Chips
        label={text.texts.filterStatus}
        value={filters.status}
        options={props.statuses}
        labelOf={(value) => text.pick(`status:${value}`, value)}
        countOf={props.countOf}
        onChange={(status) => onChange({ ...filters, status })}
      />
      <span className={styles.spacer} />
      {props.children}
    </div>
  );
}

function handlersOf(model: ListHandle, id: string): PluginCardHandlers {
  return {
    onOpen: () => void model.dispatch('openDetail', { id }),
    onAction: () => void model.dispatch('runCardAction', { id }),
    onRestoreBundled: () => void model.dispatch('restoreBundled', { id }),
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
  return (
    <div className={styles.grid}>
      {props.cards.map((card) => (
        <PluginCard key={card.id} card={card} handlers={handlersOf(model, card.id)} />
      ))}
    </div>
  );
}

function countText(text: Text, shown: number, total: number): string {
  return shown === total
    ? formatMessage(text.texts.countAll, { count: total })
    : formatMessage(text.texts.countFiltered, { shown, total });
}

/** 一组的标题：20 号粗，后面一个小计数和 ⓘ（设置稿第 4.4.4 节「层次的规矩」）。 */
function GroupTitle(props: {
  readonly title: string;
  readonly count: ReactNode;
  readonly info?: string | undefined;
  readonly aside?: ReactNode;
}): ReactNode {
  return (
    <h3 className={styles.groupTitle}>
      {props.title}
      <span className={styles.groupCount}>{props.count}</span>
      {props.info === undefined ? null : <InfoMark info={props.info} />}
      {props.aside === undefined ? null : (
        <>
          <span className={styles.spacer} />
          {props.aside}
        </>
      )}
    </h3>
  );
}

/** 一组的卡：超过 16 张先露 12 张，下面「显示其余 n 个」，点了全露（不记住，设置稿第 4.4.3 节）。 */
function FoldedCardGrid(props: {
  readonly cards: readonly ListedCard[];
  readonly model: ListHandle;
}): ReactNode {
  const { cards, model } = props;
  const text = usePluginText();
  const [isUnfolded, setUnfolded] = useState(false);
  const isFolded = !isUnfolded && cards.length > FOLD_OVER;
  if (!isFolded) {
    return <CardGrid cards={cards} model={model} />;
  }
  return (
    <>
      <CardGrid cards={cards.slice(0, FOLDED_SHOWN)} model={model} />
      <button type={PLAIN_BUTTON} className={styles.showRest} onClick={() => setUnfolded(true)}>
        {formatMessage(text.texts.showRest, { count: cards.length - FOLDED_SHOWN })}
      </button>
    </>
  );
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
          <GroupTitle
            title={text.texts[`kind:${group.kind}`]}
            count={
              group.totalCount === null
                ? group.installedCount
                : formatMessage(text.texts.systemCount, {
                    installed: group.installedCount,
                    total: group.totalCount,
                  })
            }
            info={text.texts[`groupInfo:${group.kind}`]}
          />
          <FoldedCardGrid cards={group.cards} model={props.model} />
        </section>
      ))}
    </>
  );
}

// 「要处理」一张大卡下面那句：有问题写原因，有新版本写改了什么
function AttentionText(props: { readonly item: AttentionCard }): ReactNode {
  const { line, card } = props.item;
  const text = usePluginText();
  if (line.kind === 'problem') {
    const reason =
      line.problem === undefined ? text.status(card.status) : text.diagnostic(line.problem);
    return <span className={styles.featureLine}>{reason}</span>;
  }
  return line.change === undefined ? null : (
    <span className={styles.featureLine}>{line.change}</span>
  );
}

/** 「要处理」的一张大卡（设置稿第 4.4.3 节）：上半插件颜色的底和大图标，下半名字、一句话、卡底的状态和那一个修的按钮。 */
function AttentionCardView(props: {
  readonly item: AttentionCard;
  readonly model: ListHandle;
}): ReactNode {
  const { item, model } = props;
  const { card } = item;
  const text = usePluginText();
  const handlers = handlersOf(model, card.id);
  return (
    <div
      role={ROLE_BUTTON}
      tabIndex={0}
      aria-label={text.display(card.name)}
      data-plugin-id={card.id}
      data-plate={card.plate}
      data-tone={item.line.kind}
      className={joinClassNames(styles.feature, styles.plated)}
      onClick={handlers.onOpen}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && OPEN_KEYS.has(event.key)) {
          event.preventDefault();
          handlers.onOpen();
        }
      }}
    >
      <span className={styles.featureArt}>
        <Icon
          name={item.line.kind === 'problem' ? ALERT_ICON : iconOf(card.icon)}
          size={FEATURE_ICON_SIZE}
        />
      </span>
      <span className={styles.featureBody}>
        <span className={styles.featureName}>{text.display(card.name)}</span>
        <AttentionText item={item} />
        <CardFoot card={card} handlers={handlers} />
      </span>
    </div>
  );
}

function AttentionRow(props: {
  readonly page: InstalledPage;
  readonly filters: InstalledFilters;
  readonly model: ListHandle;
}): ReactNode {
  const { page, filters, model } = props;
  const text = usePluginText();
  if (page.attention.length === 0) {
    return null;
  }
  const seeAll = (
    <button
      type={PLAIN_BUTTON}
      className={styles.link}
      onClick={() =>
        void model.dispatch('setInstalledFilters', { ...filters, status: page.attentionFilter })
      }
    >
      {formatMessage(text.texts.attentionMore, { count: page.attentionCount })}
    </button>
  );
  return (
    <section className={styles.group} aria-label={text.texts.attention}>
      <GroupTitle title={text.texts.attention} count={page.attentionCount} aside={seeAll} />
      <div className={styles.features}>
        {page.attention.map((item) => (
          <AttentionCardView key={item.card.id} item={item} model={model} />
        ))}
      </div>
    </section>
  );
}

// 已安装的状态小段：已停用、有新版本写个数，有问题的有了才出
function installedCountOf(
  counts: InstalledPage['statusCounts'],
): (status: InstalledFilters['status']) => number | null | undefined {
  return (status) => {
    if (status === 'problems') {
      return counts.problems === 0 ? null : counts.problems;
    }
    return status === 'disabled' || status === 'updates' ? counts[status] : undefined;
  };
}

function InstalledPageView(props: {
  readonly page: InstalledPage;
  readonly filters: InstalledFilters;
  readonly model: ListHandle;
}): ReactNode {
  const { page, filters, model } = props;
  const text = usePluginText();
  const change = (next: PluginFilters<InstalledFilters['status']>) =>
    void model.dispatch('setInstalledFilters', { ...filters, ...next });
  const countOf = installedCountOf(page.statusCounts);
  return (
    <>
      <SearchRow filters={filters} placeholder={text.texts.searchInstalled} onChange={change}>
        <Select
          label={text.texts.filterSort}
          value={filters.sort}
          options={SORTS}
          labelOf={(value) => text.texts[`sort:${value}`]}
          onChange={(sort) => void model.dispatch('setInstalledFilters', { ...filters, sort })}
        />
      </SearchRow>
      <ChipRow filters={filters} statuses={INSTALLED_STATUSES} countOf={countOf} onChange={change}>
        <CountLine shown={page.shown} total={page.total} info={text.texts.infoInstalled} />
      </ChipRow>
      <AttentionRow page={page} filters={filters} model={model} />
      {page.isEmpty ? <p className={styles.empty}>{text.texts.noInstalled}</p> : null}
      <InstalledGroups groups={page.groups} model={model} />
      <div className={styles.footLinks}>
        <button
          type={PLAIN_BUTTON}
          className={styles.link}
          onClick={() => void model.dispatch('openImport', {})}
        >
          {text.texts.importLocal}
        </button>
        <span className={styles.spacer} />
        <button
          type={PLAIN_BUTTON}
          className={styles.link}
          onClick={() => void model.dispatch('copyVersions', {})}
        >
          {text.texts.copyVersions}
        </button>
      </div>
    </>
  );
}

function MarketPageView(props: {
  readonly page: MarketPage;
  readonly filters: PluginFilters<MarketStatusFilter>;
  readonly source: string | undefined;
  readonly model: ListHandle;
}): ReactNode {
  const { page, filters, model } = props;
  const text = usePluginText();
  const change = (next: PluginFilters<MarketStatusFilter>) =>
    void model.dispatch('setMarketFilters', next);
  const countOf = (status: MarketStatusFilter): number | undefined =>
    status === 'updates' ? page.updatesCount : undefined;
  return (
    <>
      <SearchRow filters={filters} placeholder={text.texts.searchMarket} onChange={change} />
      <ChipRow filters={filters} statuses={MARKET_STATUSES} countOf={countOf} onChange={change}>
        <CountLine shown={page.shown} total={page.total} info={text.texts.infoMarket} />
      </ChipRow>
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
      <section className={styles.group} aria-label={text.texts.marketAll}>
        <GroupTitle title={text.texts.marketAll} count={page.shown} />
        <CardGrid cards={page.cards} model={model} />
      </section>
      <div className={styles.footLinks}>
        {props.source === undefined ? null : (
          <span>{formatMessage(text.texts.pluginSource, { source: props.source })}</span>
        )}
        <span className={styles.spacer} />
        {/* 以后能加别人发布的总清单（设置稿第 4.4.5 节），现在灰着 */}
        <button
          type={PLAIN_BUTTON}
          className={styles.link}
          disabled
          title={text.texts.manageSourcesLater}
        >
          {text.texts.manageSources}
        </button>
      </div>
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

// 「添加 ▾」：从本地导入能点；添加开发中的插件是以后的，灰着写「以后」
function AddMenu(props: { readonly model: ListHandle }): ReactNode {
  const { model } = props;
  const text = usePluginText();
  const entries = [
    { kind: 'item', id: ADD_IMPORT, label: text.texts.addImport },
    {
      kind: 'item',
      id: ADD_DEV,
      label: text.texts.addDev,
      hint: text.texts.laterHint,
      isDisabled: true,
    },
  ] as const;
  return (
    <MenuButton
      label={text.texts.addMenuLabel}
      menuLabel={text.texts.addMenuLabel}
      className={styles.button}
      entries={entries}
      onChoose={() => void model.dispatch('openImport', {})}
    >
      {text.texts.addMenu}
    </MenuButton>
  );
}

function TopBar(props: { readonly top: ListView['top']; readonly model: ListHandle }): ReactNode {
  const { top, model } = props;
  const text = usePluginText();
  const now = useNow();
  const pages = {
    installed: formatMessage(text.texts.pageInstalledCount, { count: top.installedCount }),
    market: text.texts.pageMarket,
  };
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
            {pages[each]}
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
      <AddMenu model={model} />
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

/** 「界面插件」页签起始那张卡：顶上一条（贴顶）、提示、已安装和插件市场两页（设置稿第 4.4.2～4.4.5 节）。 */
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
    <div className={joinClassNames(styles.page, subtleScrollbar)} data-plugins-page={view.top.page}>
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
        <MarketPageView
          page={view.market}
          filters={state.marketFilters}
          source={list?.source}
          model={model}
        />
      )}
    </div>
  );
}
