// 有搜索词时的内容区（照效果稿）：「这个目录里」和「这台电脑上的其他位置」两段；打的是路径时是「前往」和「下一级」。
// ↑↓ 在能走的结果里一起走，「前往」那一行不算（↩ 没选时就是前往）
import { formatMessage, type FsSuggestion } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { ICON_SIZE, type EntryImage } from '../models/entry-icons.ts';
import { isPathInput } from '../models/path-input.ts';
import type { PickerRow } from '../models/picker-rows.ts';
import type { PathChild } from '../models/picker-search.ts';
import type { PickerState } from '../models/picker-session.ts';
import { EntryName, ReasonTag } from './entry-parts.tsx';
import { entryLook } from './entry-text.ts';
import {
  usePathDisplay,
  useShownIcons,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import { EntryIcon, FolderIcon, Glyph, GLYPH } from './picker-icons.tsx';
import styles from './picker.module.css';

const LISTBOX_ROLE = 'listbox';
const OPTION_ROLE = 'option';
// 照效果稿：「这个目录里」最多列这么多，再多的接着打字筛
const MAX_HERE = 50;
// 照界面设计第 3 节：连了两台以上才在「其他位置」前面写电脑名
const MIN_HOSTS_TO_NAME = 2;

/** 结果里的一项：当前目录里的一行、后台建议的别处的目录、前往路径时的一个下一级目录。 */
export type ResultItem =
  | { readonly kind: 'here'; readonly row: PickerRow }
  | { readonly kind: 'elsewhere'; readonly suggestion: FsSuggestion }
  | { readonly kind: 'child'; readonly child: PathChild };

/** 能用 ↑↓ 走到的结果，按显示的先后。 */
export function resultItemsOf(state: PickerState): ResultItem[] {
  // 后台的回答对得上现在的搜索词才用：打字时上一个词的结果不混进来
  if (isPathInput(state.query.trim())) {
    const lookup = state.pathLookup?.input === state.query ? state.pathLookup : null;
    return (lookup?.children ?? []).map((child) => ({ kind: 'child', child }));
  }
  const here = state.rows.slice(0, MAX_HERE);
  const herePaths = new Set(here.map((row) => row.entry.path));
  const suggestions = state.suggestions?.input === state.query ? state.suggestions : null;
  const elsewhere = (suggestions?.items ?? []).filter((item) => !herePaths.has(item.path));
  return [
    ...here.map((row): ResultItem => ({ kind: 'here', row })),
    ...elsewhere.map((suggestion): ResultItem => ({ kind: 'elsewhere', suggestion })),
  ];
}

function keyOf(item: ResultItem): string {
  if (item.kind === 'here') {
    return item.row.entry.path;
  }
  return item.kind === 'elsewhere' ? item.suggestion.path : item.child.path;
}

/** 后台建议的名字：`hits` 是命中的字的下标，一个个高亮。 */
function HitLabel(props: { readonly label: string; readonly hits: readonly number[] }): ReactNode {
  const hits = new Set(props.hits);
  return (
    <span className={styles.nameText}>
      {Array.from(props.label, (character, index) =>
        hits.has(index) ? (
          <mark key={String(index)} className={styles.hit}>
            {character}
          </mark>
        ) : (
          character
        ),
      )}
    </span>
  );
}

function ResultRow(props: {
  readonly item: ResultItem;
  readonly image: EntryImage;
  readonly isActive: boolean;
  readonly onOpen: (item: ResultItem) => void;
}): ReactNode {
  const { item } = props;
  return (
    <div
      role={OPTION_ROLE}
      aria-label={labelOf(item)}
      aria-selected={props.isActive}
      aria-disabled={item.kind === 'here' && !item.row.canClick}
      className={joinClassNames(
        styles.resultRow,
        props.isActive && styles.selected,
        item.kind === 'here' && !item.row.canClick && styles.unclickable,
      )}
      onClick={() => props.onOpen(item)}
    >
      <ResultContent item={item} image={props.image} />
    </div>
  );
}

function labelOf(item: ResultItem): string {
  if (item.kind === 'here') {
    return item.row.entry.name;
  }
  return item.kind === 'elsewhere' ? item.suggestion.label : item.child.name;
}

function ResultContent(props: {
  readonly item: ResultItem;
  readonly image: EntryImage;
}): ReactNode {
  const { item } = props;
  if (item.kind === 'here') {
    return (
      <>
        <EntryIcon entry={item.row.entry} look={entryLook(item.row.entry)} image={props.image} />
        <EntryName name={item.row.entry.name} hit={item.row.hit} />
        <ReasonTag reason={item.row.disabledReason} />
      </>
    );
  }
  const label = item.kind === 'elsewhere' ? item.suggestion.label : item.child.name;
  const hits = item.kind === 'elsewhere' ? item.suggestion.hits : [];
  return (
    <>
      <FolderIcon image={props.image} />
      <HitLabel label={label} hits={hits} />
    </>
  );
}

function SectionHeading(props: {
  readonly children: ReactNode;
  readonly isBusy?: boolean | undefined;
}): ReactNode {
  return (
    <div className={styles.resultHeading}>
      {props.children}
      {props.isBusy === true ? <span className={styles.spinner} /> : null}
    </div>
  );
}

/** 「前往」那一行：要去的目录，在的话写「↩ 前往」，不在写「找不到这个目录」。 */
function GoToRow(props: { readonly state: PickerState }): ReactNode {
  const { state } = props;
  const { text } = useTextContext();
  const showPath = usePathDisplay(state);
  const lookup = state.pathLookup?.input === state.query ? state.pathLookup : null;
  const isMissing = lookup?.kind === 'missing';
  return (
    <div className={joinClassNames(styles.resultRow, isMissing && styles.unclickable)}>
      <span className={joinClassNames(styles.entryIcon, styles.lookDir)}>
        <Glyph name={isMissing ? GLYPH.alert : GLYPH.folder} />
      </span>
      <span className={styles.nameText}>{showPath(lookup?.target ?? state.query)}</span>
      <span className={styles.resultNote}>{isMissing ? text.pathMissing : text.goToHint}</span>
    </div>
  );
}

function Section(props: {
  readonly items: readonly ResultItem[];
  readonly offset: number;
  readonly activeIndex: number;
  readonly onOpen: (item: ResultItem) => void;
  readonly iconFor: (path: string) => EntryImage;
}): ReactNode {
  return (
    <>
      {props.items.map((item, index) => (
        <ResultRow
          key={keyOf(item)}
          item={item}
          image={props.iconFor(keyOf(item))}
          isActive={props.offset + index === props.activeIndex}
          onOpen={props.onOpen}
        />
      ))}
    </>
  );
}

function PathResults(props: ResultsBodyProps): ReactNode {
  const { state } = props;
  const { text } = useTextContext();
  const items = resultItemsOf(state);
  return (
    <>
      <SectionHeading>{text.goTo}</SectionHeading>
      <GoToRow state={state} />
      {items.length === 0 ? null : (
        <SectionHeading isBusy={state.pathLookup?.input !== state.query}>
          {text.pathChildren}
        </SectionHeading>
      )}
      <Section
        items={items}
        offset={0}
        activeIndex={props.activeIndex}
        onOpen={props.onOpen}
        iconFor={props.iconFor}
      />
    </>
  );
}

function NameResults(props: ResultsBodyProps): ReactNode {
  const { state } = props;
  const { text, locale } = useTextContext();
  const items = resultItemsOf(state);
  const here = items.filter((item) => item.kind === 'here');
  const elsewhere = items.filter((item) => item.kind !== 'here');
  const host = state.hosts.length >= MIN_HOSTS_TO_NAME ? state.hostId : undefined;
  const suggestions = state.suggestions?.input === state.query ? state.suggestions : null;
  const isAnswered = suggestions !== null && suggestions.status !== 'loading';
  return (
    <>
      <SectionHeading>
        {formatMessage(text.searchHere, {
          count: new Intl.NumberFormat(locale).format(state.rows.length),
        })}
      </SectionHeading>
      {here.length === 0 ? (
        <div className={styles.resultEmpty}>
          {formatMessage(text.nothingHere, { query: state.query.trim() })}
        </div>
      ) : null}
      <Section
        items={here}
        offset={0}
        activeIndex={props.activeIndex}
        onOpen={props.onOpen}
        iconFor={props.iconFor}
      />
      <SectionHeading isBusy={!isAnswered}>
        {host === undefined
          ? text.searchElsewhere
          : formatMessage(text.searchElsewhereOn, { host })}
      </SectionHeading>
      {isAnswered && elsewhere.length === 0 ? (
        <div className={styles.resultEmpty}>{text.nothingElsewhere}</div>
      ) : null}
      <Section
        items={elsewhere}
        offset={here.length}
        activeIndex={props.activeIndex}
        onOpen={props.onOpen}
        iconFor={props.iconFor}
      />
    </>
  );
}

interface ResultsProps extends PickerViewProps {
  readonly activeIndex: number;
  readonly onOpen: (item: ResultItem) => void;
}

interface ResultsBodyProps extends ResultsProps {
  readonly iconFor: (path: string) => EntryImage;
}

/** 搜索结果；每一项前面是真实图标（结果最多几十项，都要）。 */
export function SearchResults(props: ResultsProps): ReactNode {
  const { text } = useTextContext();
  const isPath = isPathInput(props.state.query.trim());
  const iconFor = useShownIcons(
    { ...props, size: ICON_SIZE.small },
    resultItemsOf(props.state).map(keyOf),
  );
  return (
    <div
      role={LISTBOX_ROLE}
      aria-label={text.searchResults}
      className={joinClassNames(styles.results, subtleScrollbar)}
    >
      {isPath ? (
        <PathResults {...props} iconFor={iconFor} />
      ) : (
        <NameResults {...props} iconFor={iconFor} />
      )}
    </div>
  );
}
