import type { ModelHandleOf } from '@openatelier/sdk';
import { useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { hostModel } from '../models/label.ts';

/** 画出设置交来的 `hostId`。 */
export function HostView(props: ViewProps<ModelHandleOf<typeof hostModel>>): ReactNode {
  const { hostId } = useModelState(props.model);
  const text = useText(messages);
  return <p aria-label={text.hostId}>{hostId}</p>;
}
