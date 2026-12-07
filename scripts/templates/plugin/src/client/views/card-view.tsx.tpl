import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { cardModel } from '../models/card.ts';
import styles from './card.module.css';

export function CardView({ model, isReadOnly }: ViewProps<ModelHandleOf<typeof cardModel>>): ReactNode {
  const state = useModelState(model);
  const text = useText(messages);
  return <div className={styles.card}>
    <output aria-label={text.title}>{state.count}</output>
    <Button disabled={isReadOnly} onClick={() => void model.dispatch('increment', {})}>{text.increment}</Button>
  </div>;
}
