import type { CanvasState, ContentTabState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, IconButton, useText } from '@openatelier/ui';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { kindCountOf, useTabLook } from './link-display.ts';
import { PickBar } from './link-layer.tsx';
import { PanelSections, type PanelScope } from './link-sections.tsx';
import { useLinks, type LinkPanel } from './link-store.ts';
import { panelTabIds } from './link-views.ts';
import styles from './links.module.css';
import {
  PANEL_WIDTH,
  panelAnchorOf,
  placePanel,
  type PanelPlacement,
  type WindowBox,
} from './panel-placement.ts';
import { useFrameLoop } from './use-frame-loop.ts';
import { useLinkDismiss } from './use-link-dismiss.ts';
import { useTabDisplaySources } from '../card/tab-display.ts';

const DIALOG_ROLE = 'dialog';
const MANUAL_POPOVER = 'manual';
const POPOVER_OPEN = ':popover-open';
const LINK_ICON = 'link';
const CLOSE_ICON = 'x';
const HEAD_ICON = 15;
const WHO_ICON = 12;
const CLOSE_ICON_SIZE = 14;
const HIDDEN: CSSProperties = { visibility: 'hidden' };

function intersects(first: WindowBox, second: WindowBox): boolean {
  return (
    first.left < second.right &&
    second.left < first.right &&
    first.top < second.bottom &&
    second.top < first.bottom
  );
}

// 面板不限高时多高：面板现在的高，减去列表露出来的，加上列表的全部
function naturalHeight(panel: HTMLElement, list: HTMLElement | null): number {
  return list === null
    ? panel.offsetHeight
    : panel.offsetHeight - list.clientHeight + list.scrollHeight;
}

interface PanelElements {
  readonly area: HTMLElement | null;
  readonly panel: HTMLElement | null;
  readonly list: HTMLElement | null;
}

// 锚点没画出来（卡滚出视口）或者整个出了画布区时不放：面板先藏起来，回来再出现
function placementNow(panel: LinkPanel, elements: PanelElements): PanelPlacement | null {
  const anchor = panelAnchorOf(elements.area, panel);
  if (anchor === null || elements.area === null || elements.panel === null) {
    return null;
  }
  const anchorBox = anchor.getBoundingClientRect();
  if (!intersects(anchorBox, elements.area.getBoundingClientRect())) {
    return null;
  }
  return placePanel(
    anchorBox,
    { width: PANEL_WIDTH, height: naturalHeight(elements.panel, elements.list) },
    {
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      kind: panel.kind === 'card' ? 'button' : 'tab',
    },
  );
}

function isSamePlacement(first: PanelPlacement | null, second: PanelPlacement | null): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

// 面板跟着锚点（按钮或页签）走：画布在滚、卡在拖时也跟得上
function usePanelPlacement(
  panel: LinkPanel,
  refs: {
    readonly panel: RefObject<HTMLElement | null>;
    readonly list: RefObject<HTMLElement | null>;
  },
): PanelPlacement | null {
  const { areaRef } = useCanvasEnvironment();
  const [placement, setPlacement] = useState<PanelPlacement | null>(null);
  useFrameLoop(true, () => {
    const next = placementNow(panel, {
      area: areaRef.current,
      panel: refs.panel.current,
      list: refs.list.current,
    });
    setPlacement((previous) => (isSamePlacement(previous, next) ? previous : next));
  });
  return placement;
}

function placementStyle(placement: PanelPlacement | null): CSSProperties {
  if (placement === null) {
    return HIDDEN;
  }
  return {
    left: placement.left,
    top: placement.top,
    width: placement.width,
    maxHeight: placement.maxHeight,
    ['--beak-x' as string]: `${placement.beakX}px`,
  };
}

/** 顶上一行：「联动 [页签图标和名字] 这张卡 · N 个页签」或「…这个页签」，右边关闭；下面一句说这是管什么的。 */
function PanelHead(props: { readonly scope: PanelScope }): ReactNode {
  const { panel, card, tabs } = props.scope;
  const text = useText(canvasMessages);
  const look = useTabLook();
  const closePanel = useLinks((state) => state.closePanel);
  const sources = useTabDisplaySources();
  const isWholeCard = panel.kind === 'card';
  // 两段以上才说「点页签展开或收起」：只有一段时没什么可收的
  const hasSections = isWholeCard && tabs.filter((tab) => kindCountOf(sources, tab) > 0).length > 1;
  const whoTab = isWholeCard ? card.tabs.find((tab) => tab.id === card.activeTabId) : tabs[0];
  const who = whoTab === undefined ? undefined : look(whoTab);
  const cardTail =
    card.tabs.length > 1
      ? formatMessage(text.panelCardTabs, { count: card.tabs.length })
      : text.panelCard;
  return (
    <>
      <div className={styles.panelHead}>
        <Icon name={LINK_ICON} size={HEAD_ICON} />
        <b className={styles.panelName}>{text.links}</b>
        {who === undefined ? null : (
          <span className={styles.who}>
            <Icon name={who.icon} size={WHO_ICON} />
            <span className={styles.whoTitle} title={who.title}>
              {who.title}
            </span>
          </span>
        )}
        <span className={styles.whoTail}>{isWholeCard ? cardTail : text.panelTab}</span>
        <span className={styles.spacer} />
        <IconButton
          icon={CLOSE_ICON}
          label={text.closePanel}
          iconSize={CLOSE_ICON_SIZE}
          onClick={closePanel}
        />
      </div>
      <div className={styles.question}>
        {isWholeCard ? text.panelCardQuestion : text.panelTabQuestion}
        {hasSections ? <span className={styles.sectionsHint}>{text.panelSectionsHint}</span> : null}
      </div>
    </>
  );
}

/** 开着的面板：画在浏览器的顶层（不被卡片、画布裁掉），按锚点放，小尖角指着锚点。 */
function OpenPanel(props: {
  readonly scope: PanelScope;
  readonly panelRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { scope, panelRef } = props;
  const { panel } = scope;
  const text = useText(canvasMessages);
  const focusRow = useLinks((state) => state.focusRow);
  const listRef = useRef<HTMLDivElement>(null);
  const placement = usePanelPlacement(panel, { panel: panelRef, list: listRef });
  // 先放进顶层再量：没打开的 popover 不占地方；放进去以后焦点给面板，Esc 和读屏都从这里开始
  useLayoutEffect(() => {
    const element = panelRef.current;
    if (element === null) {
      return;
    }
    if (!element.matches(POPOVER_OPEN)) {
      element.showPopover();
    }
    element.focus({ preventScroll: true });
  }, [panelRef]);
  return (
    <div
      ref={panelRef}
      popover={MANUAL_POPOVER}
      role={DIALOG_ROLE}
      aria-label={text.links}
      tabIndex={-1}
      className={styles.panel}
      data-link-panel={panel.kind}
      data-vertical={placement?.vertical}
      data-horizontal={placement?.horizontal}
      style={placementStyle(placement)}
      onPointerLeave={() => focusRow(null)}
      onContextMenu={(event) => event.preventDefault()}
    >
      <i className={styles.beak} />
      <PanelHead scope={scope} />
      <div ref={listRef} className={styles.panelList}>
        <PanelSections scope={scope} />
      </div>
    </div>
  );
}

function panelKeyOf(panel: LinkPanel): string {
  return panel.kind === 'card' ? panel.cardId : panel.tabId;
}

/**
 * 联动面板：开着就画；它管的卡或页签没了就自己关掉。「选择已有」点选时面板收起，底部换成提示条，选完或取消再回来。
 */
export function LinkPanelHost(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const panel = useLinks((linkState) => linkState.panel);
  const picking = useLinks((linkState) => linkState.picking);
  const closePanel = useLinks((linkState) => linkState.closePanel);
  const panelRef = useRef<HTMLDivElement>(null);
  useLinkDismiss(panelRef);
  const tabIds = panel === null ? [] : panelTabIds(state, panel);
  const card = state.cards.find((each) => each.tabs.some((tab) => tabIds.includes(tab.id)));
  const isGone = panel !== null && card === undefined;
  useEffect(() => {
    if (isGone) {
      closePanel();
    }
  }, [isGone, closePanel]);
  if (panel === null || card === undefined) {
    return null;
  }
  if (picking !== null) {
    return <PickBar picking={picking} state={state} />;
  }
  const tabs = card.tabs.filter(
    (tab): tab is ContentTabState => tab.kind === 'content' && tabIds.includes(tab.id),
  );
  return (
    <OpenPanel key={panelKeyOf(panel)} scope={{ panel, state, card, tabs }} panelRef={panelRef} />
  );
}
