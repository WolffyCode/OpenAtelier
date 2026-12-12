import { Icon, joinClassNames } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './panel.module.css';

const PLAIN_BUTTON = 'button';
const ICON_SIZE = 14;

/** 一块带标题的内容：图标、标题、一句灰字，右边可以放切换、按钮；下面是内容。 */
export function Panel(props: {
  readonly icon: string;
  readonly title: ReactNode;
  readonly note?: string | undefined;
  readonly tools?: ReactNode;
  readonly isBad?: boolean;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className={styles.panel}>
      <div className={joinClassNames(styles.head, props.isBad && styles.bad)}>
        <Icon name={props.icon} size={ICON_SIZE} />
        <span className={styles.title}>{props.title}</span>
        {props.note === undefined ? null : <span className={styles.note}>{props.note}</span>}
        <span className={styles.tools}>{props.tools}</span>
      </div>
      {props.children}
    </div>
  );
}

/** 标题右边的一个小按钮。 */
export function PanelButton(props: {
  readonly label: string;
  readonly isPressed?: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.button, props.isPressed && styles.pressed)}
      aria-pressed={props.isPressed}
      onClick={props.onClick}
    >
      {props.label}
    </button>
  );
}

/** 几种看法之间切换：表格、折线、柱状；图、源码。 */
export function ViewSwitch<Value extends string>(props: {
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
}): ReactNode {
  return props.options.map((option) => (
    <PanelButton
      key={option.value}
      label={option.label}
      isPressed={option.value === props.value}
      onClick={() => props.onChange(option.value)}
    />
  ));
}
