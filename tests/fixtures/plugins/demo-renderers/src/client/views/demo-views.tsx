import { formatMessage } from '@openatelier/sdk';
import {
  Button,
  useText,
  type ChatItemViewProps,
  type ComposerControlViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import styles from './demo-views.module.css';

/** 改的文件名以它结尾时，示例 diff 画的时候抛错：测出错只影响那一条、换下一个候选。 */
export const FAULTY_FILE_SUFFIX = '.boom';
/** 点「回答」时交回去的参数。 */
export const DEMO_ANSWER = { answer: '是' } as const;

/** 替换 `tool.edit` 的示例：文件名加上原样的 diff。 */
export function DemoEditView(props: ChatItemViewProps): ReactNode {
  const text = useText(messages);
  const { item } = props;
  if (item.kind !== 'tool.edit') {
    return null;
  }
  const { filePath, unifiedDiff } = item.data.detail;
  if (filePath.endsWith(FAULTY_FILE_SUFFIX)) {
    throw new Error(`示例 diff 故意画不出 ${filePath}`);
  }
  return (
    <div className={styles.box}>
      <div>{formatMessage(text.editTitle, { file: filePath })}</div>
      <pre className={styles.diff}>{unifiedDiff ?? ''}</pre>
    </div>
  );
}

/** `request.question` 的示例：问题和一个「回答」按钮。 */
export function DemoQuestionView(props: PendingRequestViewProps): ReactNode {
  const text = useText(messages);
  const { request, actions } = props;
  const question = request.title ?? request.name;
  return (
    <div className={styles.box}>
      <div>{formatMessage(text.questionTitle, { question })}</div>
      <Button onClick={() => actions.answer(DEMO_ANSWER)}>{text.answerYes}</Button>
    </div>
  );
}

/** 工具栏上的示例按钮：往输入框插一段模板。 */
export function DemoTemplateButton(props: ComposerControlViewProps): ReactNode {
  const text = useText(messages);
  return (
    <Button onClick={() => props.actions.insertText(text.template)}>{text.insertTemplate}</Button>
  );
}
