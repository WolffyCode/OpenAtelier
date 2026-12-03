import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { counterModel } from '../models/counter.ts';
import styles from './views.module.css';

const STATUS_ROLE = 'status';

/** 计数器：显示数字，加一、减一。 */
export function CounterView(props: ViewProps<ModelHandleOf<typeof counterModel>>): ReactNode {
  const { model, isReadOnly } = props;
  const { count } = useModelState(model);
  const text = useText(messages);
  return (
    <div className={styles.panel}>
      <output className={styles.count} role={STATUS_ROLE} aria-label={text.counter}>
        {count}
      </output>
      <div className={styles.row}>
        <Button disabled={isReadOnly} onClick={() => void model.dispatch('decrement', {})}>
          {text.decrement}
        </Button>
        <Button disabled={isReadOnly} onClick={() => void model.dispatch('increment', {})}>
          {text.increment}
        </Button>
      </div>
    </div>
  );
}
