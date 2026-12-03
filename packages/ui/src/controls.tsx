import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  Ref,
  TextareaHTMLAttributes,
} from 'react';
import styles from './controls.module.css';
import { Icon } from './icons.tsx';

// 不写 type 的 button 在表单里默认是提交按钮
const PLAIN_BUTTON = 'button';

/** 按钮的样式：普通、主要操作、危险操作（删除、丢弃）。 */
export type ButtonVariant = 'normal' | 'primary' | 'danger';

/** 把几个类名拼起来，跳过空的；JSX 里不写模板字符串。 */
export function joinClassNames(...classNames: readonly (string | undefined | false)[]): string {
  return classNames.filter(Boolean).join(' ');
}

/** 带文字的按钮。 */
export function Button(
  props: ButtonHTMLAttributes<HTMLButtonElement> & { readonly variant?: ButtonVariant },
): ReactNode {
  const { variant = 'normal', className, ...rest } = props;
  const variantClass = variant === 'normal' ? undefined : styles[variant];
  return (
    <button
      type={PLAIN_BUTTON}
      {...rest}
      className={joinClassNames(styles.button, variantClass, className)}
    />
  );
}

/** 只有图标的按钮；`label` 是给读屏和悬停提示的文字。 */
export function IconButton(
  props: ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly icon: string;
    readonly label: string;
    readonly iconSize?: number;
  },
): ReactNode {
  const { icon, label, iconSize, className, ...rest } = props;
  return (
    <button
      type={PLAIN_BUTTON}
      aria-label={label}
      title={label}
      {...rest}
      className={joinClassNames(styles.iconButton, className)}
    >
      <Icon name={icon} {...(iconSize === undefined ? {} : { size: iconSize })} />
    </button>
  );
}

/** 多行输入框。 */
export function TextArea(
  props: TextareaHTMLAttributes<HTMLTextAreaElement> & { readonly ref?: Ref<HTMLTextAreaElement> },
): ReactNode {
  const { className, ...rest } = props;
  return <textarea {...rest} className={joinClassNames(styles.textField, className)} />;
}

/** 单行输入框。 */
export function TextInput(
  props: InputHTMLAttributes<HTMLInputElement> & { readonly ref?: Ref<HTMLInputElement> },
): ReactNode {
  const { className, ...rest } = props;
  return <input {...rest} className={joinClassNames(styles.textField, className)} />;
}
