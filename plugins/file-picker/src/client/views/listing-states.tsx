// 目录读到哪了给人看的样子：慢了才出骨架和「正在读…」，读失败写原因，空的、只有隐藏文件、搜索没命中各写一句
import { formatMessage } from '@openatelier/sdk';
import { useShortcutLabel } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import type { PickerBusy } from '../models/file-operations.ts';
import type { Listing } from '../models/picker-loader.ts';
import type { PickerState } from '../models/picker-session.ts';
import { usePathDisplay, useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { Glyph, type GlyphName } from './picker-icons.tsx';
import styles from './picker.module.css';

const STATUS_ROLE = 'status';
// 选择器声明的「显示隐藏文件」的 id（index.ts）
const TOGGLE_HIDDEN_SHORTCUT = 'toggleHidden';
const ALERT_ROLE = 'alert';
const HOME_PLACE = 'home';
const BUTTON_TYPE = 'button';
// 本机读得快就不闪：120 ms 还没回才出骨架；1 秒还没回再写一句「正在读…」（界面设计第 4 节）
const SKELETON_DELAY_MS = 120;
const BANNER_DELAY_MS = 1000;
// 拷一个文件、删一项一般一眨眼就完：400 ms 还没完才写「正在拷贝…」
const BUSY_DELAY_MS = 400;
const BUSY_TEXT = {
  copying: 'busyCopying',
  moving: 'busyMoving',
  trashing: 'busyTrashing',
  removing: 'busyRemoving',
} as const;
// 骨架条长短不一，看着像真的行
const SKELETON_WIDTHS = ['46%', '38%', '52%', '30%', '44%', '36%', '50%', '34%'];
const SKELETON_ICON_WIDTH = 16;

type Text = ReturnType<typeof useTextContext>['text'];
type Failure = NonNullable<Listing['failure']>;

function isReading(listing: Listing): boolean {
  return listing.status === 'locating' || listing.status === 'loading';
}

/**
 * 同一件要等的事（`pending` 是读的那一份目录状态、正在做的文件操作，没在等时是 `null`）持续了 `delayMs` 以后才为真；
 * 做完、换了一件马上变回假。
 */
function useDelayed(pending: Listing | PickerBusy | null, delayMs: number): boolean {
  const [due, setDue] = useState<Listing | PickerBusy | null>(null);
  useEffect(() => {
    if (pending === null) {
      return undefined;
    }
    const timer = setTimeout(() => setDue(pending), delayMs);
    return () => clearTimeout(timer);
  }, [pending, delayMs]);
  return pending !== null && due === pending;
}

function readingOf(listing: Listing): Listing | null {
  return isReading(listing) ? listing : null;
}

/** 读了 1 秒还没回时顶上的一条「正在读『person』…」。 */
export function ReadingBanner(props: { readonly state: PickerState }): ReactNode {
  const { listing } = props.state;
  const { text } = useTextContext();
  const showPath = usePathDisplay(props.state);
  const isShown = useDelayed(readingOf(listing), BANNER_DELAY_MS);
  if (!isShown) {
    return null;
  }
  const name =
    listing.segments.at(-1)?.label ?? (listing.path === null ? '' : showPath(listing.path));
  return (
    <div role={STATUS_ROLE} className={styles.banner}>
      <span className={styles.spinner} />
      <span>{formatMessage(text.reading, { name })}</span>
    </div>
  );
}

/** 文件操作（拷贝、移动、删除）做了一会儿还没完时顶上的一条「正在拷贝…」。 */
export function BusyBanner(props: { readonly busy: PickerBusy | null }): ReactNode {
  const { text } = useTextContext();
  const isShown = useDelayed(props.busy, BUSY_DELAY_MS);
  if (!isShown || props.busy === null) {
    return null;
  }
  return (
    <div role={STATUS_ROLE} className={styles.banner}>
      <span className={styles.spinner} />
      <span>{text[BUSY_TEXT[props.busy]]}</span>
    </div>
  );
}

/** 读了 120 ms 还没回时的骨架条，盖在内容区上面、从 `top` 往下排（列表要让出列头）。 */
export function Skeleton(props: { readonly listing: Listing; readonly top: number }): ReactNode {
  const isShown = useDelayed(readingOf(props.listing), SKELETON_DELAY_MS);
  if (!isShown) {
    return null;
  }
  return (
    <div aria-hidden className={styles.skeleton} style={{ top: props.top }}>
      {SKELETON_WIDTHS.map((width, index) => (
        <div key={String(index)} className={styles.skeletonRow}>
          <span className={styles.skeletonBar} style={{ width: SKELETON_ICON_WIDTH }} />
          <span className={styles.skeletonBar} style={{ width }} />
        </div>
      ))}
    </div>
  );
}

function failureCopy(
  failure: Failure,
  text: Text,
): {
  readonly glyph: GlyphName;
  readonly title: string;
  readonly detail: string;
} {
  const copies = {
    'not-found': { glyph: 'alert', title: text.notFoundTitle, detail: text.notFoundDetail },
    'permission-denied': {
      glyph: 'lock',
      title: text.permissionDeniedTitle,
      detail: text.permissionDeniedDetail,
    },
    timeout: { glyph: 'lock', title: text.timeoutTitle, detail: text.timeoutDetail },
    unavailable: { glyph: 'offline', title: text.unavailableTitle, detail: text.unavailableDetail },
    failed: { glyph: 'alert', title: text.failedTitle, detail: text.failedDetail },
  } as const;
  return copies[failure];
}

/** 读失败以后能去哪：知道上一级就回上一级，不然回刚才看的目录，都没有时回主目录。 */
function FailureExit(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  if (state.listing.parent !== null) {
    return (
      <button
        type={BUTTON_TYPE}
        className={styles.footerButton}
        onClick={() => void model.dispatch('goUp', {})}
      >
        {text.goUp}
      </button>
    );
  }
  if (state.back.length > 0) {
    return (
      <button
        type={BUTTON_TYPE}
        className={styles.footerButton}
        onClick={() => void model.dispatch('goBack', {})}
      >
        {text.back}
      </button>
    );
  }
  return (
    <button
      type={BUTTON_TYPE}
      className={styles.footerButton}
      onClick={() => void model.dispatch('goToPlace', { kind: HOME_PLACE })}
    >
      {text.goHome}
    </button>
  );
}

/** 读失败：写明原因，带一个能去的地方；连不上、别的错再带「重试」。 */
export function FailureMessage(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const failure = state.listing.failure ?? 'failed';
  const copy = failureCopy(failure, text);
  const canRetry = failure === 'unavailable' || failure === 'failed';
  return (
    <div className={styles.message}>
      <div role={ALERT_ROLE}>
        <Glyph name={copy.glyph} />
        <span className={styles.messageTitle}>{copy.title}</span>
        <span>{copy.detail}</span>
        <div className={styles.messageActions}>
          <FailureExit model={model} state={state} />
          {canRetry ? (
            <button
              type={BUTTON_TYPE}
              className={styles.footerButton}
              onClick={() => void model.dispatch('reload', {})}
            >
              {text.retry}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 读完了却一行都没有：目录是空的、只有隐藏文件；有行时什么都不画。有搜索词时是搜索结果，不走这里。 */
export function EmptyMessage(props: { readonly state: PickerState }): ReactNode {
  const { state } = props;
  const { text } = useTextContext();
  const showHiddenKey = useShortcutLabel(TOGGLE_HIDDEN_SHORTCUT);
  if (state.rows.length > 0 || state.listing.status !== 'complete') {
    return null;
  }
  const onlyHidden =
    showHiddenKey === undefined
      ? text.onlyHiddenWithoutKey
      : formatMessage(text.onlyHidden, { key: showHiddenKey });
  const detail = state.listing.entries.length === 0 ? text.emptyDirectory : onlyHidden;
  return (
    <div className={styles.message}>
      <div role={STATUS_ROLE}>
        <span className={styles.messageTitle}>{text.empty}</span>
        <span>{detail}</span>
      </div>
    </div>
  );
}
