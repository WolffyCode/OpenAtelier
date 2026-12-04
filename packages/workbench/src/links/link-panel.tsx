import {
  linksOfCard,
  type CanvasState,
  type CardState,
  type ContentTabState,
} from '@openatelier/client-core';
import { formatMessage, type CardId, type OpensDeclaration } from '@openatelier/sdk';
import { Icon, IconButton, useDisplayText, useText } from '@openatelier/ui';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { messages } from '../messages.ts';
import { fitIntoWindow } from '../overlay/popover-position.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinkActions } from './link-actions.ts';
import { linkColor, rowColorStyle } from './link-colors.ts';
import { kindDisplay, opensLookupOf } from './link-display.ts';
import { PickBanner } from './link-layer.tsx';
import { CardChip, KindRows, SameCardMenu, type SameCardMenuRequest } from './link-rows.tsx';
import { useLinks, type LinkPanel } from './link-store.ts';
import { panelTabIds } from './link-views.ts';
import styles from './links.module.css';
import { useFrameLoop } from './use-frame-loop.ts';

const DIALOG_ROLE = 'dialog';
const LINK_ICON = 'link';
const CLOSE_ICON = 'x';
const RESET_ICON = 'rotate-ccw';
const HEAD_ICON_SIZE = 14;
const SMALL_ICON = 12;
const PANEL_GAP = 6;
const PANEL_WIDTH = 456;
const EDGE_MARGIN = 10;
const PLAIN_BUTTON = 'button';
const EMPTY_OPENS: OpensDeclaration = {};
// 量面板高度放位置时，最多按半个窗口高算：面板自己能滚，放不下就往上挪一点，不整个顶到窗口外
const MAX_HEIGHT_SHARE = 0.5;
const HIDDEN: CSSProperties = { visibility: 'hidden' };
// 「同一张」多选是跟面板并排画的另一块，点它不算点在面板外面
const SAME_CARD_MENU = '[data-same-card-menu]';

/** 面板挂在哪：整张卡的挂在卡的「联动」按钮下面（右对齐），一个页签的挂在那个页签下面。 */
function anchorOf(root: ParentNode | null, panel: LinkPanel): Element | null {
  const selector =
    panel.kind === 'card'
      ? `[data-link-button="${panel.cardId}"]`
      : `[data-tab-id="${panel.tabId}"], [data-sole-tab-id="${panel.tabId}"]`;
  return root?.querySelector(selector) ?? null;
}

interface PanelPlace {
  readonly left: number;
  readonly top: number;
  readonly maxHeight: number;
}

function placeNear(anchor: Element, panel: LinkPanel, height: number): PanelPlace {
  const bounds = anchor.getBoundingClientRect();
  const left = panel.kind === 'card' ? bounds.right - PANEL_WIDTH : bounds.left;
  const fitted = fitIntoWindow(
    { x: left, y: bounds.bottom + PANEL_GAP },
    { width: PANEL_WIDTH, height: Math.min(height, window.innerHeight * MAX_HEIGHT_SHARE) },
  );
  return {
    left: fitted.left,
    top: fitted.top,
    maxHeight: window.innerHeight - fitted.top - EDGE_MARGIN,
  };
}

function useTabTitle(tab: ContentTabState): { readonly title: string; readonly icon: string } {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const shown = readTabDisplay(runtime, tab, currentTabState(runtime, tab));
  return { title: display(shown.title), icon: shown.icon };
}

function TabSection(props: {
  readonly tab: ContentTabState;
  readonly state: CanvasState;
  readonly isActive: boolean;
  readonly onOpenSameCard: (request: SameCardMenuRequest) => void;
}): ReactNode {
  const { tab } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const actions = useLinkActions();
  const opens = runtime.components.get(tab.component)?.opens ?? EMPTY_OPENS;
  const { title, icon } = useTabTitle(tab);
  const isChanged = Object.keys(tab.jump ?? {}).length > 0;
  const hasKinds = Object.keys(opens).length > 0;
  return (
    <section className={styles.tabSection} data-link-section={tab.id}>
      <div className={styles.tabHead}>
        <Icon name={icon} size={HEAD_ICON_SIZE} />
        <b className={styles.ellipsis}>{title}</b>
        {props.isActive ? <span className={styles.current}>{text.currentTab}</span> : null}
        {isChanged ? <span className={styles.tag}>{text.changedTag}</span> : null}
        <span className={styles.spacer} />
        {hasKinds ? (
          <button
            type={PLAIN_BUTTON}
            className={styles.textButton}
            disabled={!isChanged}
            onClick={() => actions.resetRules(tab.id)}
          >
            {text.resetRules}
          </button>
        ) : null}
      </div>
      <KindRows tab={tab} opens={opens} state={props.state} onOpenSameCard={props.onOpenSameCard} />
    </section>
  );
}

function Incoming(props: { readonly state: CanvasState; readonly cardId: CardId }): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const opensOf = useMemo(() => opensLookupOf(runtime), [runtime]);
  const card = props.state.cards.find((each) => each.id === props.cardId);
  if (card === undefined) {
    return null;
  }
  const { incoming } = linksOfCard(props.state, card.id, opensOf);
  if (incoming.length === 0) {
    return null;
  }
  return (
    <>
      <div className={styles.sectionHeading}>{text.incomingHeading}</div>
      {incoming.map((link) => {
        const kinds = link.kinds
          .map((kind) => display(kindDisplay(runtime, kind).title))
          .join('、');
        const source = props.state.cards.find((each) => each.id === link.fromCardId);
        const sourceTab = source?.tabs.find((tab) => tab.id === link.fromTabId);
        const tabTitle =
          sourceTab === undefined
            ? ''
            : display(
                readTabDisplay(runtime, sourceTab, currentTabState(runtime, sourceTab)).title,
              );
        return (
          <div
            key={link.fromTabId}
            className={styles.incoming}
            style={rowColorStyle(linkColor(link.colorSlot))}
          >
            <i className={styles.dot} />
            <CardChip cardId={link.fromCardId} state={props.state} />
            {formatMessage(text.incomingRow, { tab: tabTitle, kinds })}
          </div>
        );
      })}
    </>
  );
}

function PanelHead(props: {
  readonly panel: LinkPanel;
  readonly tabs: readonly ContentTabState[];
  readonly tabCount: number;
}): ReactNode {
  const text = useText(messages);
  const closePanel = useLinks((state) => state.closePanel);
  const [firstTab] = props.tabs;
  const isWholeCard = props.panel.kind === 'card';
  const isChanged = !isWholeCard && Object.keys(firstTab?.jump ?? {}).length > 0;
  return (
    <div className={styles.panelHead}>
      <Icon name={LINK_ICON} size={HEAD_ICON_SIZE} />
      <b>{text.links}</b>
      {isWholeCard ? (
        <span className={styles.muted}>
          {formatMessage(text.linksOfCard, { count: props.tabCount })}
        </span>
      ) : null}
      {!isWholeCard && firstTab !== undefined ? <TabPill tab={firstTab} /> : null}
      {isWholeCard ? null : <span className={styles.muted}>{text.linksTabOnly}</span>}
      <span className={styles.spacer} />
      {isChanged ? <span className={styles.tag}>{text.changedTag}</span> : null}
      <IconButton
        icon={CLOSE_ICON}
        label={text.closePanel}
        iconSize={HEAD_ICON_SIZE}
        onClick={closePanel}
      />
    </div>
  );
}

function TabPill(props: { readonly tab: ContentTabState }): ReactNode {
  const { title, icon } = useTabTitle(props.tab);
  return (
    <span className={styles.pill}>
      <Icon name={icon} size={SMALL_ICON} />
      <span className={styles.ellipsis}>{title}</span>
    </span>
  );
}

function PanelFoot(props: { readonly tab: ContentTabState }): ReactNode {
  const text = useText(messages);
  const { runtime } = useWorkbench();
  const actions = useLinkActions();
  const isChanged = Object.keys(props.tab.jump ?? {}).length > 0;
  const opens = runtime.components.get(props.tab.component)?.opens ?? EMPTY_OPENS;
  if (Object.keys(opens).length === 0) {
    return null;
  }
  return (
    <div className={styles.panelFoot}>
      <button
        type={PLAIN_BUTTON}
        className={styles.textButton}
        disabled={!isChanged}
        onClick={() => actions.resetRules(props.tab.id)}
      >
        <Icon name={RESET_ICON} size={SMALL_ICON} /> {text.resetRules}
      </button>
      <span className={styles.spacer} />
      <span className={styles.muted}>{text.linksTravel}</span>
    </div>
  );
}

function isWithin(container: HTMLElement | null, target: EventTarget | null): boolean {
  return target instanceof Node && container?.contains(target) === true;
}

// 按在哪：「同一张」多选上，还是画布的空白处（不在面板、多选、卡片上）
function pressedWhere(
  target: EventTarget | null,
  containers: { readonly area: HTMLElement | null; readonly panel: HTMLElement | null },
): { readonly isOnMenu: boolean; readonly isOnEmptyCanvas: boolean } {
  const isOnMenu = target instanceof Element && target.closest(SAME_CARD_MENU) !== null;
  const isOnLinkUi = isOnMenu || isWithin(containers.panel, target) || isInsideCard(target);
  return { isOnMenu, isOnEmptyCanvas: isWithin(containers.area, target) && !isOnLinkUi };
}

// Esc 一层层退：先关「同一张」多选，再取消点选，最后关面板；点画布空白处也关面板（点选时不关）
function useDismissPanel(
  panelRef: { readonly current: HTMLElement | null },
  closeMenu: () => void,
  isMenuOpen: boolean,
): void {
  const { areaRef } = useCanvasEnvironment();
  const picking = useLinks((state) => state.picking);
  const stopPicking = useLinks((state) => state.stopPicking);
  const closePanel = useLinks((state) => state.closePanel);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      if (isMenuOpen) {
        closeMenu();
      } else if (picking === null) {
        closePanel();
      } else {
        stopPicking();
      }
    };
    const handlePointerDown = (event: PointerEvent): void => {
      const pressed = pressedWhere(event.target, {
        area: areaRef.current,
        panel: panelRef.current,
      });
      if (isMenuOpen && !pressed.isOnMenu) {
        closeMenu();
      }
      if (pressed.isOnEmptyCanvas && picking === null) {
        closePanel();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [areaRef, panelRef, picking, isMenuOpen, closeMenu, stopPicking, closePanel]);
}

function isSamePlace(first: PanelPlace | null, second: PanelPlace | null): boolean {
  if (first === null || second === null) {
    return first === second;
  }
  return (
    first.left === second.left && first.top === second.top && first.maxHeight === second.maxHeight
  );
}

// 面板跟着锚点（按钮或页签）走：画布在滚、卡在拖时也跟得上
function usePanelPlace(
  panel: LinkPanel,
  panelRef: RefObject<HTMLDivElement | null>,
): CSSProperties {
  const { areaRef } = useCanvasEnvironment();
  const [place, setPlace] = useState<PanelPlace | null>(null);
  useFrameLoop(true, () => {
    const anchor = anchorOf(areaRef.current, panel);
    const next =
      anchor === null ? null : placeNear(anchor, panel, panelRef.current?.offsetHeight ?? 0);
    setPlace((previous) => (isSamePlace(previous, next) ? previous : next));
  });
  return place === null ? HIDDEN : { left: place.left, top: place.top, maxHeight: place.maxHeight };
}

/** 面板管的那些页签、它们所在的卡。 */
interface PanelScope {
  readonly panel: LinkPanel;
  readonly state: CanvasState;
  readonly card: CardState;
  readonly tabs: readonly ContentTabState[];
}

// 面板里的各行：整张卡的每个页签一段，再列开到这张卡的；只管一个页签时不分段，恢复出厂默认在底下
function PanelList(props: {
  readonly scope: PanelScope;
  readonly onOpenSameCard: (request: SameCardMenuRequest) => void;
}): ReactNode {
  const { panel, state, card, tabs } = props.scope;
  const { runtime } = useWorkbench();
  const [soleTab] = panel.kind === 'card' ? [] : tabs;
  if (soleTab !== undefined) {
    return (
      <div className={styles.panelList}>
        <KindRows
          tab={soleTab}
          opens={runtime.components.get(soleTab.component)?.opens ?? EMPTY_OPENS}
          state={state}
          onOpenSameCard={props.onOpenSameCard}
        />
      </div>
    );
  }
  return (
    <div className={styles.panelList}>
      {tabs.map((tab) => (
        <TabSection
          key={tab.id}
          tab={tab}
          state={state}
          isActive={card.activeTabId === tab.id}
          onOpenSameCard={props.onOpenSameCard}
        />
      ))}
      <Incoming state={state} cardId={card.id} />
    </div>
  );
}

function OpenPanel(props: PanelScope): ReactNode {
  const { panel, card, tabs } = props;
  const text = useText(messages);
  const { runtime } = useWorkbench();
  const focusRow = useLinks((linkState) => linkState.focusRow);
  const panelRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<SameCardMenuRequest | null>(null);
  const closeMenu = useMemo(() => () => setMenu(null), []);
  useDismissPanel(panelRef, closeMenu, menu !== null);
  const placeStyle = usePanelPlace(panel, panelRef);
  const menuTab = tabs.find((tab) => tab.id === menu?.tabId);
  const isWholeCard = panel.kind === 'card';
  const [soleTab] = isWholeCard ? [] : tabs;
  return (
    <>
      <div
        ref={panelRef}
        role={DIALOG_ROLE}
        aria-label={text.links}
        className={styles.panel}
        data-link-panel={panel.kind}
        style={placeStyle}
        onPointerLeave={() => focusRow(null)}
      >
        <PanelHead panel={panel} tabs={tabs} tabCount={card.tabs.length} />
        <div className={styles.panelSub}>
          {isWholeCard ? text.linksCardHint : text.linksTabHint}
        </div>
        <PanelList scope={props} onOpenSameCard={setMenu} />
        {soleTab === undefined ? null : <PanelFoot tab={soleTab} />}
      </div>
      {menu === null || menuTab === undefined ? null : (
        <SameCardMenu
          request={menu}
          tab={menuTab}
          opens={runtime.components.get(menuTab.component)?.opens ?? EMPTY_OPENS}
        />
      )}
    </>
  );
}

/** 联动设置面板：开着就画；它管的卡或页签没了就自己关掉。「选择已有」点选时下面再加一条提示。 */
export function LinkPanelHost(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const panel = useLinks((linkState) => linkState.panel);
  const picking = useLinks((linkState) => linkState.picking);
  const closePanel = useLinks((linkState) => linkState.closePanel);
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
  const tabs = card.tabs.filter(
    (tab): tab is ContentTabState => tab.kind === 'content' && tabIds.includes(tab.id),
  );
  return (
    <>
      <OpenPanel panel={panel} state={state} card={card} tabs={tabs} />
      {picking === null ? null : (
        <PickBanner kindTitle={display(kindDisplay(runtime, picking.kind).title)} />
      )}
    </>
  );
}
