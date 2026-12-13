import type { ModelHandleOf } from '@openatelier/sdk';
import { useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { labelModelOf } from '../models/label.ts';

type BodyKey = 'notesBody' | 'syncBody' | 'firstSectionBody' | 'secondSectionBody';
type LabelProps = ViewProps<ModelHandleOf<ReturnType<typeof labelModelOf>>>;

/** 一行固定的字；设置点搜索结果交来了哪一项，再多一行写它。 */
export function labelViewOf(bodyKey: BodyKey): (props: LabelProps) => ReactNode {
  return function LabelView(props) {
    const { revealed } = useModelState(props.model);
    const text = useText(messages);
    return (
      <section aria-label={text[bodyKey]}>
        <p>{text[bodyKey]}</p>
        {revealed === null ? null : <p aria-label={text.revealed}>{revealed}</p>}
      </section>
    );
  };
}
