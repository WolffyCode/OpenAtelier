import type { CardState, CardStatus } from '@openatelier/client-core';
import { IconButton, useText } from '@openatelier/ui';
import type { MouseEvent, ReactNode } from 'react';
import { LinkButton } from '../links/link-button.tsx';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useCardActions } from './card-actions.ts';
import { fitHeaderButtons, type OptionalHeaderButton } from './header-fit.ts';

const ICON_PLUS = 'plus';
const ICON_PIN = 'pin';
const ICON_FLOAT = 'square-dashed';
const ICON_MAXIMIZE = 'maximize-2';
const ICON_RESTORE = 'minimize-2';
const ICON_CLOSE = 'x';
const ICON_MORE = 'ellipsis';
const PINNED: CardStatus = 'pinned';
const FLOATING: CardStatus = 'floating';
// 标题栏上从左到右的顺序；收进「⋯」的也按这个顺序列
const VISUAL_ORDER: readonly OptionalHeaderButton[] = ['newTab', 'pin', 'float', 'maximize'];

/** 标题栏上的一个按钮：摆出来是图标按钮，收进「⋯」是菜单里的一项。 */
interface HeaderAction {
  readonly icon: string;
  readonly label: string;
  /** 固定、悬浮这种开关按钮按下了没有；别的按钮没有这一项。 */
  readonly isPressed?: boolean;
  readonly run: () => void;
}

/** 按下「固定」或「悬浮」后这张卡该是什么状态：已经是了就变回普通，否则换过去。 */
function statusAfterPress(card: CardState, pressed: CardStatus): CardStatus {
  return card.status === pressed ? 'normal' : pressed;
}

function useHeaderActions(
  card: CardState,
  isMaximized: boolean,
): Record<OptionalHeaderButton, HeaderAction> {
  const text = useText(messages);
  const actions = useCardActions();
  const isPinned = card.status === PINNED;
  const isFloating = card.status === FLOATING;
  return {
    newTab: { icon: ICON_PLUS, label: text.newTab, run: () => actions.addBlankTab(card) },
    pin: {
      icon: ICON_PIN,
      label: isPinned ? text.unpin : text.pin,
      isPressed: isPinned,
      run: () => actions.setCardStatus(card, statusAfterPress(card, PINNED)),
    },
    float: {
      icon: ICON_FLOAT,
      label: isFloating ? text.unfloat : text.float,
      isPressed: isFloating,
      run: () => actions.setCardStatus(card, statusAfterPress(card, FLOATING)),
    },
    maximize: {
      icon: isMaximized ? ICON_RESTORE : ICON_MAXIMIZE,
      label: isMaximized ? text.restore : text.maximize,
      run: () => actions.toggleMaximize(card),
    },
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
}): ReactNode {
  const { card } = props;
  const text = useText(messages);
  const actions = useCardActions();
  const openMenu = useUi((state) => state.openMenu);
  const byId = useHeaderActions(card, props.isMaximized);
  const { shown, folded } = fitHeaderButtons(props.width);
  const openMore = (event: MouseEvent<HTMLElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    openMenu({
      anchor: { x: bounds.left, y: bounds.bottom },
      label: text.moreActions,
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
        <IconButton
          key={id}
          icon={byId[id].icon}
          label={byId[id].label}
          aria-pressed={byId[id].isPressed}
          onClick={byId[id].run}
        />
      ))}
      {folded.length === 0 ? null : (
        <IconButton icon={ICON_MORE} label={text.moreActions} aria-haspopup onClick={openMore} />
      )}
      <IconButton
        icon={ICON_CLOSE}
        label={text.closeCard}
        onClick={() => actions.closeCard(card)}
      />
    </>
  );
}
