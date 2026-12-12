import { formatMessage } from '@openatelier/sdk';
import { Icon, joinClassNames, Markdown, useText, type ChatItemViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { ItemActionsProvider } from './content-tags.tsx';
import { PanelButton } from './panel.tsx';
import { REPLY_PARTS } from './reply-parts.tsx';
import styles from './views.module.css';

const ALERT_ICON = 'triangle-alert';
const CHECK_ICON = 'check';
const PLAN_ICON = 'list-checks';
const TASKS_ICON = 'list-todo';
const ICON_SIZE = 14;
const CHECK_SIZE = 9;
const SEPARATOR = ' · ';
const TODO_DOING = 'in_progress';

/** 任务清单：「任务 2/3」和进度条，做完的打勾划掉，正在做的转圈。 */
export function TodoView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item } = props;
  if (item.kind !== 'todo') {
    return null;
  }
  const { items } = item.data;
  const done = items.filter((todo) => todo.completed).length;
  const share = items.length === 0 ? 0 : done / items.length;
  return (
    <div className={styles.todo}>
      <div className={styles.todoTitle}>
        <Icon name={TASKS_ICON} size={ICON_SIZE} />
        {formatMessage(text.todoTitle, { done, total: items.length })}
      </div>
      <div className={styles.todoBar}>
        <i style={{ transform: `scaleX(${share})` }} />
      </div>
      {items.map((todo, index) => (
        <div
          key={todo.id ?? index}
          className={joinClassNames(
            styles.todoRow,
            todo.completed && styles.todoDone,
            todo.status === TODO_DOING && styles.todoDoing,
          )}
        >
          <i className={styles.todoBox}>
            {todo.completed ? <Icon name={CHECK_ICON} size={CHECK_SIZE} /> : null}
          </i>
          <span>{todo.text}</span>
        </div>
      ))}
    </div>
  );
}

/** 一轮出错：「这一轮没跑完」、原因、复制错误。 */
export function ErrorView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, actions } = props;
  if (item.kind !== 'error') {
    return null;
  }
  const { message } = item.data;
  return (
    <div className={styles.error}>
      <Icon name={ALERT_ICON} size={ICON_SIZE} />
      <div className={styles.errorBody}>
        <b>{text.turnFailed}</b>
        <div className={styles.errorMessage}>{message}</div>
      </div>
      <PanelButton label={text.copyError} onClick={() => actions.copy(message)} />
    </div>
  );
}

/** 提供方的通知：按级别上色的一行。 */
export function NotificationView(props: ChatItemViewProps): ReactNode {
  const { item } = props;
  if (item.kind !== 'notification') {
    return null;
  }
  const levelClass = { info: styles.muted, warning: styles.warning, error: styles.bad }[
    item.data.level
  ];
  return <div className={joinClassNames(styles.notice, levelClass)}>{item.data.message}</div>;
}

/** 上下文压缩：居中一行分隔。 */
export function CompactionView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item } = props;
  if (item.kind !== 'compaction') {
    return null;
  }
  const { status, preTokens } = item.data;
  let label = text.compacted;
  if (status === 'loading') {
    label = text.compacting;
  } else if (preTokens !== undefined) {
    label = formatMessage(text.compactedTokens, { tokens: preTokens });
  }
  return <Divider>{label}</Divider>;
}

function providerLabel(provider: string, model: string | null): string {
  return model === null ? provider : provider + SEPARATOR + model;
}

/** 换了 CLI 或供应商：居中一行，从谁到谁、带过去多少上下文。 */
export function ProviderSwitchView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item } = props;
  if (item.kind !== 'providerSwitch') {
    return null;
  }
  const { data } = item;
  const label = formatMessage(text.providerSwitch, {
    from: providerLabel(data.fromProvider, data.fromModel),
    to: providerLabel(data.toProvider, data.toModel),
    items: data.context.includedItems,
    chars: data.context.charCount,
    budget: data.context.budgetChars,
  });
  return <Divider>{data.context.truncated ? label + text.providerSwitchTruncated : label}</Divider>;
}

/** 时间线里留下的计划（批了没批由工具调用的状态看）。 */
export function PlanItemView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item, actions } = props;
  if (item.kind !== 'tool.plan') {
    return null;
  }
  return (
    <div className={styles.planItem}>
      <div className={styles.cardTitle}>
        <Icon name={PLAN_ICON} size={ICON_SIZE} />
        {text.planTitle}
      </div>
      <ItemActionsProvider value={actions}>
        <Markdown text={item.data.detail.text} parts={REPLY_PARTS} />
      </ItemActionsProvider>
    </div>
  );
}

function Divider(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className={styles.divider}>
      <span>{props.children}</span>
    </div>
  );
}
