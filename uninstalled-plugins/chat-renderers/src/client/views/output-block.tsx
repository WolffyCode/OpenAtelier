import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './views.module.css';

/** 一块等宽的原文：命令、输出、要写的内容、原始数据。长了自己滚；出错的标红。 */
export function OutputBlock(props: {
  readonly children: string;
  readonly isError?: boolean;
}): ReactNode {
  const className = joinClassNames(styles.output, subtleScrollbar, props.isError && styles.bad);
  return <pre className={className}>{props.children}</pre>;
}
