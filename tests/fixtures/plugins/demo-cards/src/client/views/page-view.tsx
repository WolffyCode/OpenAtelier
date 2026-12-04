import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { textPageModel } from '../models/page.ts';
import styles from './views.module.css';

/** 文本页、网页：显示收到的标题，以及按规则打开到它过几次。 */
export function PageView(props: ViewProps<ModelHandleOf<typeof textPageModel>>): ReactNode {
  const { title, revealCount } = useModelState(props.model);
  const text = useText(messages);
  return (
    <div className={styles.panel}>
      <div className={styles.pageTitle}>{title === '' ? text.untitled : title}</div>
      <span className={styles.hint}>{formatMessage(text.revealCount, { count: revealCount })}</span>
    </div>
  );
}
