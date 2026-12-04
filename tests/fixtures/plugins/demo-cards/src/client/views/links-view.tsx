import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, Icon, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { KINDS, LINK_ITEMS, type linksModel } from '../models/links.ts';
import styles from './views.module.css';

const ICON_SIZE = 14;
const ICON_BY_KIND: Readonly<Record<string, string>> = {
  [KINDS.text]: 'file-text',
  [KINDS.web]: 'globe',
  [KINDS.video]: 'play',
};
const FALLBACK_ICON = 'link';

/** 链接卡：一列链接，点一条就打开它，开到哪张卡由这个页签的联动设置定。 */
export function LinksView(props: ViewProps<ModelHandleOf<typeof linksModel>>): ReactNode {
  const { model, isReadOnly } = props;
  const text = useText(messages);
  return (
    <div className={styles.panel}>
      <span className={styles.hint}>{text.linksHint}</span>
      <div className={styles.links}>
        {LINK_ITEMS.map((item) => (
          <Button
            key={item.title}
            className={styles.link}
            disabled={isReadOnly}
            onClick={() => void model.dispatch('open', item)}
          >
            <Icon name={ICON_BY_KIND[item.kind] ?? FALLBACK_ICON} size={ICON_SIZE} />
            <span>{item.title}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
