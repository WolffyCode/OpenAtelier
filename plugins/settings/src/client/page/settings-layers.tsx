import { formatMessage, type DisplayText, type JsonValue } from '@openatelier/sdk';
import {
  CardBox,
  type ContentFit,
  joinClassNames,
  prefersReducedMotion,
  ContentFitContext,
  SettingsDrillRow,
  SettingsNextProvider,
  SettingsPane,
  SettingsSection,
  subtleScrollbar,
  useDisplayText,
  useText,
} from '@openatelier/ui';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import type {
  SettingsEntry,
  SettingsRowSummary,
  SettingsRowSummarySource,
} from '../registry/settings-definitions.ts';
import type {
  SettingsContent,
  SettingsLayer,
  SettingsPageState,
} from '../registry/settings-page.ts';
import { useLayerTitle } from './content-title.ts';
import { messages } from './messages.ts';
import { useRegistryRevision } from './settings-hooks.ts';
import { useSettingsRuntime } from './settings-runtime.ts';
import styles from './settings.module.css';

const GROUP_ROLE = 'group';
const STATUS_ROLE = 'status';
const OFF_GRID = { cols: 0, rows: 0 } as const;
// 子页那几行跟页的第一层一起按内容长高、整层一起滚
const FIT_CONTENT: ContentFit = 'content';
const ENTER_MS = 320;
const LEAVE_MS = 200;
const ENTER_FROM_PX = 40;
const RETURN_FROM_PX = -32;
const FADE_MS = 140;
const FLASH_MS = 1400;
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 一份内容：经组件宿主画，宽高由外框量；列表经 `isOpenNext` 标出下一层是从哪一项进去的。 */
function ContentView(props: {
  readonly content: SettingsContent;
  readonly isShown: boolean;
  readonly fit: ContentFit;
}): ReactNode {
  const { content, isShown, fit } = props;
  const { page, facades } = useSettingsRuntime();
  const isOpenNext = useCallback(
    (kind: string, target: JsonValue) => page.isOpenNext(content.contentId, { kind, target }),
    [page, content.contentId],
  );
  return (
    <div className={styles.content} data-content-id={content.contentId}>
      <SettingsNextProvider isOpenNext={isOpenNext}>
        <CardBox
          cells={OFF_GRID}
          fit={fit}
          renderContent={(size) =>
            facades.components.render(content.contentId, {
              size,
              isFocused: isShown,
              isReadOnly: false,
              fit,
            })
          }
        />
      </SettingsNextProvider>
    </div>
  );
}

const NO_SUMMARY = (): (() => void) => () => undefined;

// 子页那一行写的说明、现在的值、改没改过：跟着信号源变，各取成字符串和布尔（同一份不变时快照才稳）；没有信号源只写名字
function useRowSummary(source: SettingsRowSummarySource | undefined) {
  const display = useDisplayText();
  const subscribe = useCallback(
    (listener: () => void) => source?.subscribe(listener) ?? NO_SUMMARY(),
    [source],
  );
  const textOf = (pick: (summary: SettingsRowSummary) => DisplayText) => () =>
    source === undefined ? undefined : display(pick(source.get()));
  return {
    description: useSyncExternalStore(
      subscribe,
      textOf((summary) => summary.description),
    ),
    value: useSyncExternalStore(
      subscribe,
      textOf((summary) => summary.value),
    ),
    isChanged: useSyncExternalStore(subscribe, () => source?.get().isChanged === true),
  };
}

/** 子页在父页第一层的那一行：往下一层的一行，点了开那个子页。 */
function SubpageRow(props: { readonly subpage: SettingsEntry }): ReactNode {
  const { subpage } = props;
  const { page, facades } = useSettingsRuntime();
  const display = useDisplayText();
  const summary = useRowSummary(subpage.summary);
  return (
    <SettingsDrillRow
      title={display(subpage.title)}
      description={summary.description}
      value={summary.value}
      isChanged={summary.isChanged}
      onOpen={() => {
        page.open(subpage.id).catch(facades.notifications.reportFailure);
      }}
    />
  );
}

/** 页的第一层下面：它的子页，每个一行，点了往下一层；用设置零件排成跟页里一样的一栏、一组（需求 0287，0292 收回 ui）。 */
function SubpageRows(props: { readonly entryId: string }): ReactNode {
  const { registry } = useSettingsRuntime();
  useRegistryRevision();
  const subpages = registry.subpages(props.entryId);
  if (subpages.length === 0) {
    return null;
  }
  return (
    <ContentFitContext value={FIT_CONTENT}>
      <SettingsPane>
        <SettingsSection>
          {subpages.map((subpage) => (
            <SubpageRow key={subpage.id} subpage={subpage} />
          ))}
        </SettingsSection>
      </SettingsPane>
    </ContentFitContext>
  );
}

/** 主机组的页在本机 host 连不上时：不挂内容、不叫醒插件，画这一块（V41）。 */
function HostUnreachable(): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.placeholder} role={STATUS_ROLE}>
      <p className={styles.placeholderTitle}>
        {formatMessage(text.hostUnreachable, { host: text.localHost })}
      </p>
      <p className={styles.placeholderDetail}>{text.hostUnreachableDetail}</p>
    </div>
  );
}

function LayerView(props: {
  readonly layer: SettingsLayer;
  readonly isShown: boolean;
  readonly isHostMissing: boolean;
  readonly onFocusIn: (layerId: string, element: HTMLElement) => void;
}): ReactNode {
  const { layer, isShown } = props;
  const display = useDisplayText();
  const title = display(useLayerTitle(layer));
  const isWaiting = layer.isWaitingForHost || props.isHostMissing;
  // 一页的第一层（页自己的内容、插进来的节、子页那几行）按内容长高、整层一起滚；往下开的层只有一份内容，照外框画、它自己滚
  // （步骤卡那条不动的底栏靠这个）
  const fit: ContentFit = layer.entryId === undefined ? 'frame' : 'content';
  return (
    <section
      role={GROUP_ROLE}
      aria-label={title}
      className={joinClassNames(styles.layer, subtleScrollbar)}
      data-settings-layer={layer.id}
      data-fit={fit}
      data-hidden={!isShown}
      inert={!isShown}
      aria-hidden={!isShown}
      tabIndex={-1}
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLElement) {
          props.onFocusIn(layer.id, event.target);
        }
      }}
    >
      {isWaiting ? (
        <HostUnreachable />
      ) : (
        <div className={styles.layerContents}>
          {layer.contents.map((content) => (
            <ContentView key={content.contentId} content={content} isShown={isShown} fit={fit} />
          ))}
        </div>
      )}
      {layer.entryId === undefined || isWaiting ? null : <SubpageRows entryId={layer.entryId} />}
    </section>
  );
}

function slide(element: HTMLElement, fromPx: number, durationMs: number): void {
  const isReduced = prefersReducedMotion();
  const from = isReduced
    ? { opacity: 0 }
    : { opacity: 0, transform: `translateX(${String(fromPx)}px)` };
  const to = isReduced ? { opacity: 1 } : { opacity: 1, transform: 'none' };
  element.animate([from, to], { duration: isReduced ? FADE_MS : durationMs, easing: 'ease-out' });
}

function focusFirstIn(layer: HTMLElement): void {
  const target = layer.querySelector<HTMLElement>(FOCUSABLE) ?? layer;
  target.focus({ preventScroll: true });
}

/** 回来时焦点落在当初点进去的那一行，那一行亮一下：退回上一层、退回组的总览页都用它。 */
export function returnFocusTo(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  element.setAttribute('data-flash', '');
  window.setTimeout(() => element.removeAttribute('data-flash'), FLASH_MS);
}

/**
 * 层进退时的动效和焦点（需求 0270）：进一层从右边滑进来、焦点落在新一层第一个能操作的东西上；退一层从左边滑回来、焦点回到那一层
 * 最后有焦点的那一行并亮一下。上面几层一直挂着，滚动位置自己留着。
 */
function shownLayerElement(
  area: HTMLDivElement | null,
  layer: SettingsLayer | undefined,
): HTMLElement | null {
  if (area === null || layer === undefined) {
    return null;
  }
  return area.querySelector<HTMLElement>(`[data-settings-layer="${layer.id}"]`);
}

// 退回来：从左边滑回来，焦点回到当初点进去的那一行；那一行没了就落在这一层里第一个能操作的
function returnTo(element: HTMLElement, row: HTMLElement | undefined): void {
  slide(element, RETURN_FROM_PX, LEAVE_MS);
  if (row?.isConnected === true) {
    returnFocusTo(row);
  } else {
    focusFirstIn(element);
  }
}

function useLayerMotion(
  areaRef: RefObject<HTMLDivElement | null>,
  layers: readonly SettingsLayer[],
  focused: RefObject<Map<string, HTMLElement>>,
): void {
  const previous = useRef<readonly SettingsLayer[]>(layers);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = layers;
    const last = layers.at(-1);
    const element = shownLayerElement(areaRef.current, last);
    if (element === null || last === undefined || before.at(-1)?.id === last.id) {
      return;
    }
    const isBack = before.some((layer) => layer.id === last.id);
    if (isBack) {
      returnTo(element, focused.current.get(last.id));
      return;
    }
    slide(element, ENTER_FROM_PX, ENTER_MS);
    focusFirstIn(element);
  }, [areaRef, layers, focused]);
}

/** 一页开着的层：只露最后一层，上面几层挂着、藏起来（`inert`）。 */
export function SettingsLayers(props: {
  readonly state: SettingsPageState;
  /** 这一页在主机组、本机 host 又连不上：每一层都画占位。 */
  readonly isHostMissing: boolean;
}): ReactNode {
  const { layers } = props.state;
  const areaRef = useRef<HTMLDivElement>(null);
  // 每一层里最后有焦点的那一行：往下开时上一层变成 inert、焦点就丢了，所以在焦点进来时就记下
  const focused = useRef(new Map<string, HTMLElement>());
  useLayerMotion(areaRef, layers, focused);
  return (
    <div ref={areaRef} className={joinClassNames(styles.layers, subtleScrollbar)}>
      {layers.map((layer, index) => (
        <LayerView
          key={layer.id}
          layer={layer}
          isShown={index === layers.length - 1}
          isHostMissing={props.isHostMissing}
          onFocusIn={(layerId, element) => focused.current.set(layerId, element)}
        />
      ))}
    </div>
  );
}
