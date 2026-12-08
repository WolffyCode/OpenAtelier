import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { LINK_ITEMS, type linksModel } from '../models/links.ts';
import styles from './views.module.css';

/** 链接卡：一列链接，点一条就打开它，开到哪张卡由这个页签的联动设置定。 */
export function LinksView(props: ViewProps<ModelHandleOf<typeof linksModel>>): ReactNode {
  const { model, isReadOnly } = props;
  return (
    <div className={styles.panel}>
      <div className={styles.links}>
        {LINK_ITEMS.map((item) => (
          <Button
            key={item.title}
            disabled={isReadOnly}
            onClick={() => void model.dispatch('open', item)}
          >
            <span>{item.title}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
