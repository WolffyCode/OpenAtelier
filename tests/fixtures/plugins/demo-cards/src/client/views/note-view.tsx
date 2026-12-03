import type { ModelHandleOf } from '@openatelier/sdk';
import { Button, TextArea, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { noteModel } from '../models/note.ts';
import styles from './views.module.css';

const PRIMARY = 'primary';

/** 便签：一个输入框和一个保存按钮。 */
export function NoteView(props: ViewProps<ModelHandleOf<typeof noteModel>>): ReactNode {
  const { model, isReadOnly } = props;
  const state = useModelState(model);
  const text = useText(messages);
  const isDirty = state.draft !== state.saved;
  return (
    <div className={styles.panel}>
      <TextArea
        className={styles.noteText}
        aria-label={text.note}
        placeholder={text.notePlaceholder}
        value={state.draft}
        disabled={isReadOnly}
        onChange={(event) => void model.dispatch('write', { text: event.target.value })}
      />
      <div className={styles.row}>
        <Button
          variant={PRIMARY}
          disabled={isReadOnly || !isDirty}
          onClick={() => void model.dispatch('save', {})}
        >
          {text.save}
        </Button>
      </div>
    </div>
  );
}
