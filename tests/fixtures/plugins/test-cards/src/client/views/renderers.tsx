import { formatMessage } from '@openatelier/sdk';
import {
  Button,
  useText,
  type ChatItemViewProps,
  type ComposerControlViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { rendererMessages } from '../../../i18n/renderers.ts';

const ANSWER = { answer: '是' } as const;
const FAULTY_FILE_SUFFIX = '.boom';

/** 文件名携带故障输入，验证渲染槽的回退边界。 */
export function EditProbe(props: ChatItemViewProps): ReactNode {
  const text = useText(rendererMessages);
  if (props.item.kind !== 'tool.edit') {
    return null;
  }
  const { filePath } = props.item.data.detail;
  if (filePath.endsWith(FAULTY_FILE_SUFFIX)) {
    throw new Error('渲染器夹具故意失败');
  }
  return <span>{formatMessage(text.edit, { file: filePath })}</span>;
}

export function QuestionProbe(props: PendingRequestViewProps): ReactNode {
  const text = useText(rendererMessages);
  return <Button onClick={() => props.actions.answer(ANSWER)}>{text.answer}</Button>;
}

export function ComposerProbe(props: ComposerControlViewProps): ReactNode {
  const text = useText(rendererMessages);
  return <Button onClick={() => props.actions.insertText(text.template)}>{text.insert}</Button>;
}
