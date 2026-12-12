import type { CardState } from '@openatelier/client-core';
import { IconButton, useText } from '@openatelier/ui';
import type { MouseEvent, ReactNode } from 'react';
import { LinkButton } from '../links/link-button.tsx';
import { messages } from '../messages.ts';
import { useOverlays } from '../overlay/overlay-store.ts';
import { useCardActions } from './card-actions.ts';
import { fitHeaderButtons, type OptionalHeaderButton } from './header-fit.ts';

const ICON_PLUS = 'plus';
const ICON_MAXIMIZE = 'maximize';
const ICON_RESTORE = 'minimize';
const ICON_CLOSE = 'x';
const ICON_MORE = 'more';
// 顶部栏按钮的图标 15，格子 24 × 24（图标规范第 3 节）
const HEADER_ICON_SIZE = 15;
// 标题栏上从左到右的顺序；收进「⋯」的也按这个顺序列
const VISUAL_ORDER: readonly OptionalHeaderButton[] = ['newTab', 'maximize'];

/** 卡片的一个操作：标题栏上摆出来是图标按钮，收进「⋯」、放进页签菜单是一项（需求 0075）。 */
interface HeaderAction {
  readonly icon: string;
  readonly label: string;
  readonly run: () => void;
}

/** 卡片的那几个操作：新增页签、放大，各自的名字、图标、做法；标题栏和页签菜单共用这一份。 */
export type CardButtonActions = Readonly<Record<OptionalHeaderButton, HeaderAction>>;

/** 卡片的那几个操作（{@link CardButtonActions}），名字跟着卡的状态（放大了是「还原」）。 */
export function useCardButtonActions(card: CardState, isMaximized: boolean): CardButtonActions {
  const text = useText(messages);
  const actions = useCardActions();
  return {
    newTab: { icon: ICON_PLUS, label: text.newTab, run: () => actions.addBlankTab(card) },
    maximize: {
      icon: isMaximized ? ICON_RESTORE : ICON_MAXIMIZE,
      label: isMaximized ? text.restore : text.maximize,
      run: () => actions.toggleMaximize(card),
    },
  };
}

/** 标题栏上一个按钮的图标、名字、做法；「⋯」的做法要知道是哪个按钮按的，所以收点击事件。 */
interface HeaderButtonSpec {
  readonly icon: string;
  readonly label: string;
  readonly run: (event: MouseEvent<HTMLElement>) => void;
}

/** 标题栏上的按钮（几个操作、「⋯」、关上）：图标一律 15（图标规范第 3 节）。 */
function headerButtonOf(action: HeaderButtonSpec): {
  readonly icon: string;
  readonly iconSize: number;
  readonly label: string;
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
} {
  return {
    icon: action.icon,
    iconSize: HEADER_ICON_SIZE,
    label: action.label,
    onClick: action.run,
  };
}

/**
 * 卡片标题栏右边的按钮：最左边「联动」、最右边「关闭」总在；中间的放不下时按常用程度收进「⋯」
 * （{@link fitHeaderButtons}），标题和页签条才不会被挤没。
 */
export function CardHeaderButtons(props: {
  readonly card: CardState;
  readonly isMaximized: boolean;
  /** 标题栏的像素宽度：卡多宽它就多宽。 */
  readonly width: number;
  /** 几个页签时页签条此刻占的宽度（需求 0080）；只有一个页签时不给。 */
  readonly stripWidth?: number | undefined;
}): ReactNode {
  const { card } = props;
  const text = useText(messages);
  const actions = useCardActions();
  const openMenu = useOverlays((state) => state.openMenu);
  const closeMenu = useOverlays((state) => state.closeMenu);
  const openedBy = useOverlays((state) => state.menu?.opener);
  const byId = useCardButtonActions(card, props.isMaximized);
  const { shown, folded } = fitHeaderButtons(props.width, props.stripWidth);
  // 「⋯」点一下开、再点一下关
  const toggleMore = (event: MouseEvent<HTMLElement>): void => {
    if (openedBy === event.currentTarget) {
      closeMenu();
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    openMenu({
      anchor: { x: bounds.left, y: bounds.bottom },
      label: text.moreActions,
      opener: event.currentTarget,
      entries: VISUAL_ORDER.filter((id) => folded.includes(id)).map((id) => ({
        kind: 'item',
        id,
        label: byId[id].label,
        icon: byId[id].icon,
        onSelect: byId[id].run,
      })),
    });
  };
  return (
    <>
      <LinkButton card={card} />
      {VISUAL_ORDER.filter((id) => shown.includes(id)).map((id) => (
        <IconButton key={id} {...headerButtonOf(byId[id])} />
      ))}
      {folded.length === 0 ? null : (
        <IconButton
          {...headerButtonOf({ icon: ICON_MORE, label: text.moreActions, run: toggleMore })}
          aria-haspopup
        />
      )}
      <IconButton
        {...headerButtonOf({
          icon: ICON_CLOSE,
          label: text.closeCard,
          run: () => actions.closeCard(card),
        })}
        data-close-card
      />
    </>
  );
}
