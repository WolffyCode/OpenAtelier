import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { FAULTY_PARTS, type FaultyPart, type faultyModel } from '../models/faulty.ts';
import styles from './views.module.css';

const LABEL_KEYS = {
  view: 'breakView',
  title: 'breakTitle',
  icon: 'breakIcon',
  dirty: 'breakDirty',
  activate: 'breakActivate',
} as const satisfies Record<FaultyPart, keyof ReturnType<typeof messages.pick>>;

/** 出错卡：每个按钮弄坏一部分；视图坏了就在渲染时抛错。 */
export function FaultyView(props: ViewProps<ModelHandleOf<typeof faultyModel>>): ReactNode {
  const { model } = props;
  const { brokenParts } = useModelState(model);
  const text = useText(messages);
  if (brokenParts.includes('view')) {
    throw new Error('出错卡：视图故意出错');
  }
  return (
    <div className={styles.panel}>
      <span className={styles.hint}>{text.faultyHint}</span>
      <div className={styles.row}>
        {FAULTY_PARTS.map((part) => (
          <Button
            key={part}
            disabled={brokenParts.includes(part)}
            onClick={() => void model.dispatch('breakPart', { part })}
          >
            {text[LABEL_KEYS[part]]}
          </Button>
        ))}
      </div>
    </div>
  );
}
