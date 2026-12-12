import type { CardState } from '@openatelier/client-core';
import { IconButton, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useLinks } from './link-store.ts';
import styles from './links.module.css';

const LINK_ICON = 'link';
// 跟顶部栏别的按钮一样 15（图标规范第 3 节）
const LINK_ICON_SIZE = 15;

/**
 * 卡片标题栏按钮最左边的「联动」：点开这张卡每个页签的联动设置，再点关掉；鼠标停在上面画进出这张卡的线。
 * 卡里有页签改过规则时右上角有个小点。
 */
export function LinkButton(props: { readonly card: CardState }): ReactNode {
  const { card } = props;
  const text = useText(canvasMessages);
  const isOpen = useLinks(
    (state) => state.panel?.kind === 'card' && state.panel.cardId === card.id,
  );
  const openPanel = useLinks((state) => state.openPanel);
  const closePanel = useLinks((state) => state.closePanel);
  const hoverCard = useLinks((state) => state.hoverCard);
  const isChanged = card.tabs.some(
    (tab) => tab.kind === 'content' && Object.keys(tab.jump ?? {}).length > 0,
  );
  return (
    <span className={styles.linkButton} data-changed={isChanged}>
      <IconButton
        icon={LINK_ICON}
        iconSize={LINK_ICON_SIZE}
        label={text.links}
        title={isChanged ? text.linksChanged : text.links}
        aria-expanded={isOpen}
        data-link-button={card.id}
        onClick={() => (isOpen ? closePanel() : openPanel({ kind: 'card', cardId: card.id }))}
        onPointerEnter={() => hoverCard(card.id)}
        onPointerLeave={() => hoverCard(null)}
      />
    </span>
  );
}
