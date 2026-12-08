import {
  Icon,
  joinClassNames,
  requestKeyProps,
  subtleScrollbar,
  type RequestKey,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './request.module.css';

const ICON_SIZE = 16;
const PLAIN_BUTTON = 'button';
const KEY_LABELS: Readonly<Partial<Record<RequestKey, string>>> = { Enter: '↩', Escape: 'Esc' };

/** 请求卡上按钮的样子：主要的、一般的、不显眼的（拒绝、退回）、危险的。 */
export type RequestButtonLook = 'primary' | 'normal' | 'quiet' | 'danger';

/** 请求卡上的一个按钮；给了 `requestKey` 就写上键，输入框空着时按那个键等于点它。 */
export function RequestButton(props: {
  readonly label: string;
  readonly look: RequestButtonLook;
  readonly requestKey?: RequestKey | undefined;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
}): ReactNode {
  const { requestKey } = props;
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.button, styles[props.look])}
      disabled={props.isDisabled}
      onClick={props.onClick}
      {...(requestKey === undefined ? {} : requestKeyProps(requestKey))}
    >
      <span>{props.label}</span>
      {requestKey === undefined ? null : (
        <kbd aria-hidden>{KEY_LABELS[requestKey] ?? requestKey}</kbd>
      )}
    </button>
  );
}

/** 要你处理的一张卡：标题一行、内容（长了自己滚）、底下的按钮一直看得见。 */
export function RequestCard(props: {
  readonly icon: string;
  readonly title: string;
  /** 标题后面一句小字。 */
  readonly note?: string | undefined;
  /** 停在那句小字上时的提示，比如缩短了的目录的完整路径。 */
  readonly noteTitle?: string | undefined;
  /** 标题行最右边，比如几题里的第几题。 */
  readonly aside?: ReactNode;
  readonly children: ReactNode;
  readonly buttons: ReactNode;
}): ReactNode {
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <Icon name={props.icon} size={ICON_SIZE} />
        <span className={styles.title}>{props.title}</span>
        <span className={styles.note} title={props.noteTitle}>
          {props.note}
        </span>
        {props.aside}
      </div>
      <div className={joinClassNames(styles.body, subtleScrollbar)}>{props.children}</div>
      <div className={styles.buttons}>{props.buttons}</div>
    </div>
  );
}
